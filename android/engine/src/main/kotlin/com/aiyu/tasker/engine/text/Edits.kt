package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** What one can do to a page while writing. All of it is pure: a page goes in, a new one comes out. */
object Edits {
    /* -------------------------------------------------------- Letters */

    /** Typing: `[from, to)` of the line becomes `insert`, which takes over the marks before it unless `marks` says otherwise. */
    fun replace(doc: DocNode, path: List<Int>, from: Int, to: Int, insert: String, marks: Set<String>? = null): Edited {
        val line = doc.at(path)
        val start = line.content.snap(from, toEnd = from == to)
        val end = if (from == to) start else line.content.snap(to, toEnd = true)
        val given = if (line.type == "code_block") emptyList() else marks?.map { DocMark(it) }?.ordered() ?: inherited(line.content, start)
        val text = if (line.type.startsWith("table_")) insert.replace('\n', ' ') else insert
        val new = when {
            line.type == "code_block" -> listOf(DocNode("text", text = text))
            else -> text.split('\n').flatMapIndexed { i, part -> listOfNotNull(HARD_BREAK.takeIf { i > 0 }, DocNode("text", text = part, marks = given)) }
        }
        return doc.splice(path, start, end, new)
    }

    /** As ProseMirror does it: links and linked places do not grow at their end. */
    private fun inherited(nodes: List<DocNode>, at: Int): List<DocMark> {
        val before = nodes.slice(at - 1, at).firstOrNull()
        val after = nodes.slice(at, at + 1).firstOrNull()
        val (main, other) = if (before == null) after to null else before to after
        return main?.marks.orEmpty().filter { m -> (m.type != "link" && m.type != "linked") || other != null && m in other.marks }
    }

    private fun List<DocMark>.ordered() = sortedBy { MARK_ORDER.indexOf(it.type) }

    private fun DocNode.splice(path: Path, from: Int, to: Int, new: List<DocNode>): Edited {
        val doc = map(path) { it.copy(content = joined(it.content.slice(0, from) + new + it.content.slice(to, Int.MAX_VALUE))) }
        return Edited(doc, Caret(path, from + new.sumOf { it.width }))
    }

    private fun DocNode.marked(path: Path, from: Int, to: Int, by: (List<DocMark>) -> List<DocMark>): Edited = map(path) { line ->
        val a = line.content.snap(from, false)
        val b = line.content.snap(to, true)
        line.copy(content = joined(line.content.slice(0, a) + line.content.slice(a, b).map { it.copy(marks = by(it.marks).ordered()) } + line.content.slice(b, Int.MAX_VALUE)))
    }.let { Edited(it, Caret(path, to)) }

    /** strong, em, strike or code. */
    fun toggleMark(doc: DocNode, path: List<Int>, from: Int, to: Int, type: String): Edited {
        val line = doc.at(path)
        if (line.type == "code_block" || from >= to) return Edited(doc, Caret(path, to))
        val all = line.content.slice(from, to).all { n -> n.marks.any { it.type == type } }
        return doc.marked(path, from, to) { marks -> marks.filter { it.type != type } + if (all) emptyList() else listOf(DocMark(type)) }
    }

    /** `href` null takes the link away. */
    fun setLink(doc: DocNode, path: List<Int>, from: Int, to: Int, href: String?): Edited = doc.marked(path, from, to) { marks ->
        marks.filter { it.type != "link" } + listOfNotNull(href?.let { DocMark("link", JsonObject(attrs("href" to it, "title" to null))) })
    }

    /** `colour` null takes it away. Text that is a real link stays one. */
    fun setColour(doc: DocNode, path: List<Int>, from: Int, to: Int, colour: Colour?): Edited = if (doc.at(path).type == "code_block") Edited(doc, null) else doc.marked(path, from, to) { marks ->
        val link = marks.find { it.type == "link" }
        if (link != null && colourOf(link.attrs.string("href").orEmpty()) == null) marks
        else marks - listOfNotNull(link).toSet() + listOfNotNull(colour?.let { DocMark("link", JsonObject(attrs("href" to colourHref(it), "title" to null))) })
    }

    /** The place a task was made of. */
    fun link(doc: DocNode, path: List<Int>, from: Int, to: Int, ref: Int): Edited =
        doc.marked(path, from, to) { it + DocMark("linked", JsonObject(attrs("ref" to ref))) }

    fun insertRef(doc: DocNode, at: Caret, ref: Int): Edited {
        val e = doc.insertAtom(at, DocNode("ref", attrs("n" to ref)))
        return replace(e.doc, at.path, e.caret!!.offset, e.caret.offset, " ", emptySet())
    }

    fun insertImage(doc: DocNode, at: Caret, src: String, alt: String): Edited =
        doc.insertAtom(at, DocNode("image", attrs("src" to src, "alt" to alt, "title" to null)))

    /** A link with its own text, and room behind it. */
    fun insertLink(doc: DocNode, at: Caret, href: String, text: String): Edited {
        if (doc.at(at.path).type == "code_block") return replace(doc, at.path, at.offset, at.offset, href)
        val offset = doc.at(at.path).content.snap(at.offset, true)
        val link = DocNode("text", text = text, marks = listOf(DocMark("link", JsonObject(attrs("href" to href, "title" to null)))))
        return doc.splice(at.path, offset, offset, listOf(link, DocNode("text", text = " ")))
    }

    /** An equation in the line. */
    fun insertMath(doc: DocNode, at: Caret, tex: String): Edited {
        val offset = doc.at(at.path).content.snap(at.offset, true)
        return doc.splice(at.path, offset, offset, listOf(DocNode("text", text = "$"), DocNode("text", text = tex, marks = listOf(DocMark("code"))), DocNode("text", text = "$ ")))
    }

    private fun DocNode.insertAtom(at: Caret, node: DocNode): Edited {
        if (at(at.path).type == "code_block") return replace(this, at.path, at.offset, at.offset, node.lineText)
        val offset = at(at.path).content.snap(at.offset, true)
        return splice(at.path, offset, offset, listOf(node))
    }

    /** Several lines are read as Markdown; in a table or code they stay text. */
    fun paste(doc: DocNode, path: List<Int>, from: Int, to: Int, text: String): Edited {
        val clean = text.replace("\r\n", "\n")
        val blocks = parseMarkdown(clean).content
        val line = doc.at(path)
        if ('\n' !in clean.trim('\n') || line.type != "paragraph") return replace(doc, path, from, to, clean.trim('\n').let { if (line.type == "code_block") clean else it })
        val cut = doc.splice(path, from, to, emptyList())
        val rest = cut.doc.at(path).content
        if (blocks.size == 1 && blocks[0].type == "paragraph") return cut.doc.splice(path, from, from, blocks[0].content)
        val before = PARAGRAPH.copy(content = rest.slice(0, from))
        val after = PARAGRAPH.copy(content = rest.slice(from, Int.MAX_VALUE))
        // The first entry of a list has to begin with a line, even an empty one.
        val keep = before.content.isNotEmpty() || path.last() == 0 && path.size > 1
        val out = cut.doc.swap(path) { listOfNotNull(before.takeIf { keep }) + blocks + after }
        return Edited(out, Caret(path.moved(blocks.size + if (keep) 1 else 0), 0))
    }

    /* -------------------------------------------------------- Enter and Backspace */

    /** Enter: splits the line; a list goes on; in an empty list item the list ends. */
    fun enter(doc: DocNode, at: Caret): Edited {
        val (path, offset) = at
        val line = doc.at(path)
        val before = line.content.slice(0, line.content.snap(offset, true))
        val after = line.content.slice(line.content.snap(offset, true), Int.MAX_VALUE)
        val parent = doc.at(path.dropLast(1))
        when (line.type) {
            "code_block" -> {
                val text = line.content.joinToString("") { it.text!! }
                // An empty line at the end, and Enter once more: out of the code.
                if (offset != text.length || !text.endsWith("\n")) return replace(doc, path, offset, offset, "\n")
                return Edited(replace(doc, path, text.length - 1, text.length, "").doc.swap(path) { listOf(it, PARAGRAPH) }, Caret(path.moved(1), 0))
            }
            "table_cell", "table_header" -> {
                val table = path.dropLast(2)
                val (row, column) = path.takeLast(2)
                val grown = if (row == doc.at(table).content.lastIndex) addRow(doc, path).doc else doc
                val cells = grown.at(table + (row + 1)).content.size
                return Edited(grown, Caret(table + (row + 1) + minOf(column, cells - 1), 0))
            }
            "decision_title" -> return Edited(doc, Caret(path.moved(1), 0))
            "decision_why" -> {
                val next = path.dropLast(1).moved(1)
                val there = doc.at(next.dropLast(1)).content.getOrNull(next.last())
                val out = if (there == PARAGRAPH) doc else doc.swap(path.dropLast(1)) { listOf(it, PARAGRAPH) }
                return Edited(out, Caret(next, 0))
            }
            "question" -> return if (line.content.isEmpty()) Edited(doc.map(path) { PARAGRAPH }, Caret(path, 0))
                else Edited(doc.swap(path) { listOf(it.copy(content = before), DocNode("question", attrs("answer" to null), after)) }, Caret(path.moved(1), 0))
        }
        if (line.content.isEmpty() && parent.type == "list_item" && path.last() > 0 && path.last() == parent.content.lastIndex) {
            // Only the empty line leaves the entry; what stands above it stays.
            val item = path.dropLast(1)
            val list = item.dropLast(1)
            // Out of a column means below all of them.
            val columns = isColumns(doc.at(list))
            val next = if (columns) doc.at(list).content.size else item.last() + 1
            // The empty line that is there already will do.
            val room = columns && doc.at(list.dropLast(1)).content.getOrNull(list.last() + 1) == PARAGRAPH
            val out = doc.map(item) { it.copy(content = it.content.dropLast(1)) }.swap(list) { l ->
                val order = l.attrs.int("order")
                val rest = l.copy(attrs = if (order == null) l.attrs else l.attrs + attrs("order" to order + next), content = l.content.drop(next))
                listOfNotNull(l.copy(content = l.content.take(next)), PARAGRAPH.takeIf { !room }, rest.takeIf { it.content.isNotEmpty() })
            }
            return Edited(out, Caret(list.moved(1), 0))
        }
        if (line.content.isEmpty() && parent.type in setOf("list_item", "blockquote") && path.last() == parent.content.lastIndex) return lift(doc, path)
        if (parent.type == "list_item") {
            val open = toggleOpen(parent.content[0].content.joinToString("") { it.lineText })
            val item = path.dropLast(1)
            // An open toggle and a column go on inside; a closed toggle keeps what is folded away, and the next entry begins below it.
            if ((open == true || isColumns(doc.at(item.dropLast(1)))) && line.type == "paragraph" && line.content.isNotEmpty() && (path.last() > 0 || offset > 1))
                return Edited(doc.swap(path) { listOf(it.copy(content = before), it.copy(content = after)) }, Caret(path.moved(1), 0))
            if (open == false && path.last() == 0 && offset > 1)
                return Edited(doc.map(path) { it.copy(content = before) }.swap(item) { listOf(it, DocNode("list_item", attrs("checked" to null), listOf(PARAGRAPH.copy(content = after)))) }, Caret(item.moved(1) + 0, 0))
            val checked = parent.attrs.bool("checked")
            val split = doc.swap(path.dropLast(1)) { item ->
                val i = path.last()
                listOf(
                    item.copy(content = item.content.take(i) + line.copy(content = before)),
                    item.copy(attrs = item.attrs + attrs("checked" to checked?.let { false }), content = listOf(PARAGRAPH.copy(content = after)) + item.content.drop(i + 1)),
                )
            }
            return Edited(split, Caret(path.dropLast(1).moved(1) + 0, 0))
        }
        // Behind a heading ordinary text goes on; in front of one there is room for a line.
        val first = if (before.isEmpty() && after.isNotEmpty()) PARAGRAPH else line.copy(content = before)
        val second = if (after.isEmpty()) PARAGRAPH else line.copy(content = after)
        return Edited(doc.swap(path) { listOf(first, second) }, Caret(path.moved(1), 0))
    }

    /** Backspace at the start of a line: takes back what the line is, or joins it with the one above. */
    fun backspace(doc: DocNode, path: List<Int>): Edited {
        val line = doc.at(path)
        val parent = doc.at(path.dropLast(1))
        val stay = Edited(doc, Caret(path, 0))
        when (line.type) {
            "question", "heading", "code_block" -> return Edited(doc.map(path) { asParagraph(it) }, Caret(path, 0))
            "decision_why" -> return Edited(doc, Caret(path.moved(-1), doc.at(path.moved(-1)).length))
            "decision_title" -> return if (parent.content.all { it.content.isEmpty() }) Edited(doc.map(path.dropLast(1)) { PARAGRAPH }, Caret(path.dropLast(1), 0)) else stay
            "table_cell", "table_header" -> {
                val table = path.dropLast(2)
                val empty = doc.at(table).content.all { r -> r.content.all { it.content.isEmpty() } }
                return if (empty) Edited(doc.map(table) { PARAGRAPH }, Caret(table, 0)) else stay
            }
        }
        if (path.last() == 0 && parent.type == "list_item" && isColumns(doc.at(path.dropLast(2)))) return dropColumn(doc, path.dropLast(1))
        if (path.last() == 0) return if (parent.type in setOf("list_item", "blockquote")) lift(doc, path) else stay
        val above = doc.at(path.moved(-1))
        val lines = linesOf(doc)
        val previous = lines[lines.indexOfFirst { it.path == path } - 1]
        val target = Caret(previous.path, previous.text.length)
        if (above.type in setOf("horizontal_rule", "embed", "table", "decision") || previous.solid && previous.path == path.moved(-1)) {
            // An empty line goes, unless it is the last one; else the caret goes up. What has no text goes itself.
            if (line.content.isEmpty() && path.last() < parent.content.lastIndex) return Edited(doc.without(path), target.takeIf { above.type in setOf("table", "decision") } ?: Caret(path, 0))
            return if (above.type in setOf("table", "decision")) Edited(doc, target) else Edited(doc.without(path.moved(-1)), Caret(path.moved(-1), 0))
        }
        if (line.content.isEmpty()) return Edited(doc.without(path), target)
        if (previous.type == "code_block") return Edited(doc, target)
        return Edited(doc.map(previous.path) { it.copy(content = joined(it.content + line.content)) }.without(path), target)
    }

    private fun asParagraph(n: DocNode): DocNode =
        if (n.type != "code_block") PARAGRAPH.copy(content = n.content)
        else PARAGRAPH.copy(content = n.content.flatMap { it.text!!.split('\n') }.flatMapIndexed { i, s -> listOfNotNull(HARD_BREAK.takeIf { i > 0 }, s.takeIf(String::isNotEmpty)?.let { DocNode("text", text = it) }) })

    /** Out of the innermost list or quote. What stood around it stays in one. */
    private fun lift(doc: DocNode, path: Path): Edited {
        val inner = doc.around(path.dropLast(1), "list_item", "blockquote") ?: return Edited(doc, Caret(path, 0))
        if (doc.at(inner).type == "list_item") return outdent(doc, Caret(path, 0))
        val i = path[inner.size]
        val out = doc.swap(inner) { q ->
            listOfNotNull(q.copy(content = q.content.take(i)).takeIf { i > 0 }, q.content[i], q.copy(content = q.content.drop(i + 1)).takeIf { i < q.content.lastIndex })
        }
        return Edited(out, Caret(inner.moved(if (i > 0) 1 else 0) + path.drop(inner.size + 1), 0))
    }

    /* -------------------------------------------------------- Lists */

    fun canIndent(doc: DocNode, path: List<Int>): Boolean = canOutdent(doc, path) && doc.around(path, "list_item")!!.last() > 0
    /** Columns stay side by side. */
    fun canOutdent(doc: DocNode, path: List<Int>): Boolean = doc.around(path, "list_item").let { it != null && !isColumns(doc.at(it.dropLast(1))) }

    fun indent(doc: DocNode, at: Caret): Edited {
        val item = doc.around(at.path, "list_item")?.takeIf { it.last() > 0 } ?: return Edited(doc, at)
        val list = doc.at(item.dropLast(1))
        val moving = doc.at(item)
        val above = item.moved(-1)
        val last = doc.at(above).content.last()
        val joins = last.type == list.type
        val out = doc.map(above) { a ->
            a.copy(content = if (joins) a.content.dropLast(1) + last.copy(content = last.content + moving) else a.content + list.copy(attrs = list.attrs - "order", content = listOf(moving)))
        }.swap(item) { emptyList() }
        val inList = if (joins) doc.at(above).content.lastIndex to last.content.size else doc.at(above).content.size to 0
        return Edited(out, Caret(above + inList.first + inList.second + at.path.drop(item.size), at.offset))
    }

    fun outdent(doc: DocNode, at: Caret): Edited {
        val item = doc.around(at.path, "list_item") ?: return Edited(doc, at)
        val list = item.dropLast(1)
        val outer = list.dropLast(1)
        val i = item.last()
        val l = doc.at(list)
        val rest = at.path.drop(item.size)
        val before = l.copy(content = l.content.take(i)).takeIf { i > 0 }
        val after = l.copy(content = l.content.drop(i + 1)).takeIf { i < l.content.lastIndex }
        if (outer.isNotEmpty() && doc.at(outer).type == "list_item") {
            // The entries below become those of the one that moves out.
            val out = doc.swap(outer) { o ->
                val at0 = list.last()
                val moved = l.content[i].let { it.copy(content = it.content + listOfNotNull(after) + o.content.drop(at0 + 1)) }
                listOf(o.copy(content = o.content.take(at0) + listOfNotNull(before)), moved)
            }
            return Edited(out, Caret(outer.moved(1) + rest, at.offset))
        }
        val order = l.attrs.int("order")
        val out = doc.swap(list) {
            listOfNotNull(before) + l.content[i].content + listOfNotNull(after?.let { if (order == null) it else it.copy(attrs = it.attrs + attrs("order" to order + if (i > 0) i + 1 else 0)) })
        }
        return Edited(out, Caret(list.moved((if (i > 0) 1 else 0) + rest.first()) + rest.drop(1), at.offset))
    }

    fun toggleCheck(doc: DocNode, path: List<Int>): Edited {
        val item = doc.around(path, "list_item") ?: return Edited(doc, null)
        return Edited(doc.map(item) { it.copy(attrs = it.attrs + attrs("checked" to (it.attrs.bool("checked") != true))) }, null)
    }

    /* -------------------------------------------------------- What a line is */

    fun kindOf(line: Line): BlockKind = when (line.type) {
        "heading" -> when (line.attrs.int("level")) { 1 -> BlockKind.Heading1; 2 -> BlockKind.Heading2; else -> BlockKind.Heading3 }
        "code_block" -> BlockKind.Code
        "question" -> BlockKind.Question
        else -> when (val f = line.frames.lastOrNull { it is Frame.Bullet || it is Frame.Quote }) {
            // What stands below the first line of an entry is a line of its own.
            is Frame.Bullet -> if (!f.first) BlockKind.Paragraph else if (f.checked != null) BlockKind.Check else if (f.number != null) BlockKind.Numbered else BlockKind.Bullet
            is Frame.Quote -> BlockKind.Quote
            else -> BlockKind.Paragraph
        }
    }

    /** The same kind once more turns it back into an ordinary line. */
    fun setKind(doc: DocNode, path: List<Int>, kind: BlockKind): Edited {
        val line = linesOf(doc).first { it.path == path }
        if (line.frames.any { it is Frame.Cell || it is Frame.Decision }) return Edited(doc, Caret(path, line.text.length))
        if (line.sign > 0 && line.toggle == null) {
            // A column begins with its sign, so what it is to become stands below that.
            if (kind == BlockKind.Paragraph) return Edited(doc, Caret(path, line.text.length))
            val rest = replace(doc, path, 0, line.sign, "").doc.at(path)
            return setKind(doc.swap(path) { listOf(PARAGRAPH.copy(content = listOf(DocNode("text", text = "$COLUMN "))), rest) }, path.moved(1), kind)
        }
        if (line.sign > 0) return setKind(replace(doc, path, 0, line.sign, "").doc, path, kind)
        val now = kindOf(line)
        val want = if (now == kind) BlockKind.Paragraph else kind
        // Below the first line of an entry it changes where it stands.
        val inside = path.last() > 0 && doc.at(path.dropLast(1)).type == "list_item"
        if (want in LIST_KINDS) return toList(doc, path, want, inside)
        var e = Edited(doc, Caret(path, 0))
        while (!inside && e.doc.around(e.caret!!.path, "list_item") != null) e = outdent(e.doc, e.caret!!)
        if (want == BlockKind.Paragraph && now == BlockKind.Quote) e = lift(e.doc, e.caret!!.path)
        val at = e.caret!!.path
        val out = e.doc.map(at) { n ->
            val p = asParagraph(n)
            when (want) {
                BlockKind.Heading1 -> p.copy(type = "heading", attrs = attrs("level" to 1))
                BlockKind.Heading2 -> p.copy(type = "heading", attrs = attrs("level" to 2))
                BlockKind.Heading3 -> p.copy(type = "heading", attrs = attrs("level" to 3))
                BlockKind.Question -> p.copy(type = "question", attrs = attrs("answer" to null))
                BlockKind.Code -> DocNode("code_block", attrs("params" to ""), joined(listOf(DocNode("text", text = p.content.joinToString("") { it.lineText.replace("\uFFFC", "") }))))
                BlockKind.Quote -> DocNode("blockquote", content = listOf(p))
                else -> p
            }
        }
        val there = if (want == BlockKind.Quote) at + 0 else at
        return Edited(out, Caret(there, out.at(there).length))
    }

    /** A quote with an emoji in front. */
    fun setCallout(doc: DocNode, path: List<Int>): Edited = become(doc, path, BlockKind.Quote).let { e -> inFront(e, e.caret!!.path, "$CALLOUT ") }

    fun setToggle(doc: DocNode, path: List<Int>): Edited {
        val e = become(doc, path, BlockKind.Bullet)
        val item = e.doc.around(e.caret!!.path, "list_item") ?: return e
        return if (toggleOpen(e.doc.at(item + 0).content.joinToString("") { it.lineText }) != null) e else inFront(e, item + 0, "$OPEN ")
    }

    private fun become(doc: DocNode, path: Path, kind: BlockKind): Edited =
        linesOf(doc).first { it.path == path }.let { if (kindOf(it) == kind && (it.sign == 0 || it.toggle != null)) Edited(doc, Caret(path, it.text.length)) else setKind(doc, path, kind) }

    private fun inFront(e: Edited, path: Path, text: String): Edited {
        if (e.doc.at(path).type != "paragraph") return e
        val c = e.caret!!
        return Edited(replace(e.doc, path, 0, 0, text, emptySet()).doc, if (c.path == path) c.copy(offset = c.offset + text.length) else c)
    }

    /** Opens or closes the toggle `item`. A caret in what disappears goes to its title. */
    fun flipToggle(doc: DocNode, item: List<Int>, at: Caret): Edited {
        val title = item + 0
        val open = toggleOpen(doc.at(title).content.joinToString("") { it.lineText }) ?: return Edited(doc, null)
        val out = replace(doc, title, 0, 1, if (open) CLOSED else OPEN).doc
        return Edited(out, Caret(title, out.at(title).length).takeIf { open && at.path != title && at.path.take(item.size) == item })
    }

    private val LIST_KINDS = setOf(BlockKind.Bullet, BlockKind.Numbered, BlockKind.Check)

    private fun toList(doc: DocNode, path: Path, kind: BlockKind, inside: Boolean): Edited {
        val type = if (kind == BlockKind.Numbered) "ordered_list" else "bullet_list"
        fun item(n: DocNode) = n.copy(attrs = n.attrs + attrs("checked" to if (kind == BlockKind.Check) n.attrs.bool("checked") ?: false else null))
        val end = doc.at(path).length
        if (!inside) doc.around(path, "list_item")?.let { it ->
            val out = doc.map(it.dropLast(1)) { l -> l.copy(type = type, attrs = (l.attrs - "order") + if (type == "ordered_list") attrs("order" to 1) else emptyMap(), content = l.content.map(::item)) }
            return Edited(out, Caret(path, end))
        }
        val list = DocNode(type, attrs("tight" to true) + if (type == "ordered_list") attrs("order" to 1) else emptyMap(), listOf(item(DocNode("list_item", content = listOf(asParagraph(doc.at(path)))))))
        val above = path.last().takeIf { it > 0 }?.let { doc.at(path.moved(-1)) }
        if (above?.type != type || isColumns(above)) return Edited(doc.map(path) { list }, Caret(path + 0 + 0, end))
        // Goes on with the list above.
        val out = doc.map(path.moved(-1)) { it.copy(content = it.content + list.content) }.swap(path) { emptyList() }
        return Edited(out, Caret(path.moved(-1) + above.content.size + 0, end))
    }

    /** Attributes of the block itself, such as `answer` of a question or `params` of code. */
    fun setAttrs(doc: DocNode, path: List<Int>, attrs: Map<String, JsonElement>): Edited = Edited(doc.map(path) { it.copy(attrs = it.attrs + attrs) }, null)

    /* -------------------------------------------------------- While typing */

    private val LINE_RULES = listOf<Pair<Regex, (MatchResult) -> BlockKind?>>(
        Regex("""^\s*[-+*] $""") to { _ -> BlockKind.Bullet },
        Regex("""^[0-9]+\. $""") to { _ -> BlockKind.Numbered },
        Regex("""^\[( |x|X)?] $""") to { _ -> BlockKind.Check },
        Regex("""^\s*> $""") to { _ -> BlockKind.Quote },
        Regex("""^\? $""") to { _ -> BlockKind.Question },
        Regex("""^#{1,3} $""") to { m -> listOf(BlockKind.Heading1, BlockKind.Heading2, BlockKind.Heading3)[m.value.length - 2] },
        Regex("""^```$""") to { _ -> BlockKind.Code },
    )
    private val MARK_RULES = listOf(
        Regex("""(?:^|\s)(\*\*([^*\s][^*]*[^*\s]|[^*\s])\*\*)$""") to "strong",
        Regex("""(?:^|[^*A-Za-z0-9_])(\*([^*\s][^*]*[^*\s]|[^*\s])\*)$""") to "em",
        Regex("""(?:^|\s)(`([^`]+)`)$""") to "code",
        Regex("""(?:^|\s)(~~([^~\s][^~]*[^~\s]|[^~\s])~~)$""") to "strike",
    )
    /** `src/shared/ligatures.ts`; longer ones first. */
    private val LIGATURES = listOf("←>" to "↔", "<=>" to "⇔", "->" to "→", "<-" to "←", "=>" to "⇒", "..." to "…", " -- " to " – ")

    /**
     * What the letters just typed before the caret mean: `# `, `- `, `1. `, `[ ] `, `? `, `> `, ``` and --- at the start of
     * a line, `**bold**` and the like, arrows. `null` if they are just letters.
     */
    fun shortcut(doc: DocNode, at: Caret): Edited? {
        val line = linesOf(doc).firstOrNull { it.path == at.path } ?: return null
        if (line.type == "code_block" || line.spans.any { it.type == "code" && at.offset > it.from && at.offset <= it.to }) return null
        val before = line.text.take(at.offset)
        if (line.type == "paragraph") {
            if (before == "---" && line.text == "---") return insertRule(replace(doc, at.path, 0, 3, "").doc, at.path)
            for ((re, kindOf) in LINE_RULES) {
                val m = re.find(before) ?: continue
                val kind = kindOf(m) ?: continue
                val inItem = line.frames.lastOrNull() as? Frame.Bullet
                if (kind == BlockKind.Check && inItem?.first == true) {
                    val cut = replace(doc, at.path, 0, at.offset, "")
                    return Edited(cut.doc.map(inItem.path) { it.copy(attrs = it.attrs + attrs("checked" to m.value.contains('x', true))) }, cut.caret)
                }
                // In a list `- ` begins one further in, which Tab does here.
                if (inItem?.first == true && kind != BlockKind.Question || kind == this.kindOf(line)) return null
                val e = setKind(replace(doc, at.path, 0, at.offset, "").doc, at.path, kind)
                val order = m.value.trim().removeSuffix(".").toIntOrNull()
                val list = e.caret!!.path.dropLast(2)
                val out = when {
                    kind == BlockKind.Numbered && order != null && e.doc.at(list).content.size == 1 -> e.doc.map(list) { it.copy(attrs = it.attrs + attrs("order" to order)) }
                    kind == BlockKind.Check && m.value.contains('x', true) -> toggleCheck(e.doc, e.caret.path).doc
                    else -> e.doc
                }
                return Edited(out, Caret(e.caret.path, 0))
            }
        }
        for ((re, mark) in MARK_RULES) {
            val g = re.find(before)?.groups ?: continue
            val from = g[1]!!.range.first
            val length = g[2]!!.value.length
            val sign = (g[1]!!.value.length - length) / 2
            val open = replace(doc, at.path, from + sign + length, at.offset, "").doc
            val bare = replace(open, at.path, from, from + sign, "").doc
            return Edited(toggleMark(bare, at.path, from, from + length, mark).doc, Caret(at.path, from + length), emptySet())
        }
        val (from, to) = LIGATURES.firstOrNull { before.endsWith(it.first) } ?: return null
        return replace(doc, at.path, at.offset - from.length, at.offset, to)
    }

    /* -------------------------------------------------------- Blocks */

    /** Behind the block one is in, or in its place if that is an empty line. A line to go on in follows. */
    private fun DocNode.insertBlock(path: Path, node: DocNode, inside: Path? = null): Edited {
        val top = path.first()
        val replaces = content[top] == PARAGRAPH
        val at = if (replaces) top else top + 1
        val rest = content.drop(top + 1)
        val room = if (rest.firstOrNull()?.type == "paragraph") emptyList() else listOf(PARAGRAPH)
        val out = copy(content = content.take(at) + node + room + rest)
        return Edited(out, Caret(inside?.let { listOf(at) + it } ?: listOf(at + 1), 0))
    }

    fun insertRule(doc: DocNode, path: List<Int>): Edited = doc.insertBlock(path, DocNode("horizontal_rule"))

    fun insertToc(doc: DocNode, path: List<Int>): Edited = doc.insertBlock(path, PARAGRAPH.copy(content = listOf(DocNode("text", text = TOC))))

    fun insertMathBlock(doc: DocNode, path: List<Int>): Edited = insertCodeBlock(doc, path, MATH, "")

    /** With the caret at the end of [text]. */
    fun insertCodeBlock(doc: DocNode, path: List<Int>, params: String, text: String): Edited =
        doc.insertBlock(path, DocNode("code_block", attrs("params" to params), if (text.isEmpty()) emptyList() else listOf(DocNode("text", text = text)))).let { it.copy(caret = Caret(it.caret!!.path.moved(-1), text.length)) }

    fun insertColumns(doc: DocNode, path: List<Int>, count: Int): Edited {
        val column = DocNode("list_item", attrs("checked" to null), listOf(PARAGRAPH.copy(content = listOf(DocNode("text", text = "$COLUMN ")))))
        return doc.insertBlock(path, DocNode("bullet_list", attrs("tight" to true), List(count) { column }), listOf(0, 0)).let { it.copy(caret = it.caret!!.copy(offset = 2)) }
    }

    /** Backspace at the start of a column: an empty one goes, else there are no columns any more. */
    fun dropColumn(doc: DocNode, item: List<Int>): Edited {
        val list = item.dropLast(1)
        val columns = doc.at(list).content.map { c ->
            c.content.toMutableList().apply { this[0] = this[0].let { it.copy(content = it.content.slice(2, Int.MAX_VALUE)) } }
        }
        val own = columns[item.last()]
        if (columns.size > 1 && own.size == 1 && own[0].content.isEmpty()) {
            val out = doc.without(item)
            val near = linesOf(out).last { it.path.take(item.size) == list + maxOf(0, item.last() - 1) }
            return Edited(out, Caret(near.path, near.text.length))
        }
        return Edited(doc.swap(list) { columns.flatten() }, Caret(list.moved(columns.take(item.last()).sumOf { it.size }), 0))
    }

    /** A line with nothing but a link: a file, or with [SYNCED] in front the text of a page. */
    fun insertLinkBlock(doc: DocNode, path: List<Int>, href: String, text: String): Edited =
        doc.insertBlock(path, PARAGRAPH.copy(content = listOf(DocNode("text", text = text, marks = listOf(DocMark("link", JsonObject(attrs("href" to href, "title" to null))))))))

    /** What a button puts below the line it is in. `at` is the caret, which stays where it is. */
    fun addTodo(doc: DocNode, line: List<Int>, text: String, at: Caret): Edited {
        val below = doc.belowOf(line)
        val item = DocNode("list_item", attrs("checked" to false), listOf(PARAGRAPH.copy(content = joined(listOf(DocNode("text", text = text))))))
        val next = doc.at(below.dropLast(1)).content.getOrNull(below.last())
        // To-dos that stand there already go on as one list.
        if (next?.type == "bullet_list" && next.content[0].attrs.bool("checked") != null)
            return Edited(doc.map(below) { it.copy(content = listOf(item) + it.content) }, at.copy(path = at.path.shifted(below + 0)))
        return doc.addBelow(line, DocNode("bullet_list", attrs("tight" to true), listOf(item)), at)
    }
    fun addRefBelow(doc: DocNode, line: List<Int>, ref: Int, at: Caret): Edited = doc.addBelow(line, PARAGRAPH.copy(content = listOf(DocNode("ref", attrs("n" to ref)))), at)

    private fun DocNode.addBelow(line: Path, node: DocNode, at: Caret): Edited {
        val below = belowOf(line)
        return Edited(swap(below.moved(-1)) { listOf(it, node) }, at.copy(path = at.path.shifted(below)))
    }
    /** Where a block below this line goes: a table and a decision hold none. */
    private fun DocNode.belowOf(line: Path): Path = (around(line, "table", "decision") ?: line).moved(1)
    /** The same place after something came in at `new`. */
    private fun Path.shifted(new: Path): Path {
        val i = new.lastIndex
        return if (size > i && take(i) == new.dropLast(1) && this[i] >= new[i]) take(i) + (this[i] + 1) + drop(i + 1) else this
    }

    fun insertTable(doc: DocNode, path: List<Int>, column1: String, column2: String): Edited = doc.insertBlock(
        path,
        DocNode("table", content = listOf(
            DocNode("table_row", content = listOf(column1, column2).map { cell("table_header", it) }),
            DocNode("table_row", content = List(2) { cell("table_cell") }),
        )),
        listOf(0, 0),
    )

    private fun cell(type: String, text: String = "") =
        DocNode(type, attrs("colspan" to 1, "rowspan" to 1), if (text.isEmpty()) emptyList() else listOf(DocNode("text", text = text)))

    fun insertDecision(doc: DocNode, path: List<Int>, date: String): Edited =
        doc.insertBlock(path, DocNode("decision", attrs("date" to date), listOf(DocNode("decision_title"), DocNode("decision_why"))), listOf(0))

    /** `kind`: zeichnung or katalog. */
    fun insertEmbed(doc: DocNode, path: List<Int>, kind: String, name: String): Edited =
        doc.insertBlock(path, DocNode("embed", attrs("kind" to kind, "name" to name)))

    /** Of the cell at `path`. Removing the last row or column removes the table. */
    fun addRow(doc: DocNode, path: List<Int>): Edited {
        val row = path.dropLast(1)
        val new = DocNode("table_row", content = doc.at(row).content.map { c -> cell("table_cell").let { it.copy(attrs = it.attrs + c.attrs.filterKeys { k -> k == "align" }) } })
        return Edited(doc.swap(row) { listOf(it, new) }, Caret(row.moved(1) + 0, 0))
    }
    /** Tab, as on the web: to the end of the next cell; after the last one comes a new row. */
    fun nextCell(doc: DocNode, path: List<Int>): Edited {
        val table = path.dropLast(2)
        val (row, column) = path.takeLast(2)
        val across = column + 1 < doc.at(table + row).content.size
        val grown = if (!across && row == doc.at(table).content.lastIndex) addRow(doc, path).doc else doc
        val next = table + (if (across) row else row + 1) + (if (across) column + 1 else 0)
        return Edited(grown, Caret(next, linesOf(grown).first { it.path == next }.text.length))
    }
    fun addColumn(doc: DocNode, path: List<Int>): Edited {
        val column = path.last()
        val out = doc.map(path.dropLast(2)) { t ->
            t.copy(content = t.content.mapIndexed { i, r ->
                val at = minOf(column + 1, r.content.size)
                r.copy(content = r.content.take(at) + cell(if (i == 0) "table_header" else "table_cell") + r.content.drop(at))
            })
        }
        return Edited(out, Caret(path.moved(1), 0))
    }
    fun removeRow(doc: DocNode, path: List<Int>): Edited {
        val row = path.dropLast(1)
        val table = row.dropLast(1)
        if (doc.at(table).content.size == 1) return removeBlock(doc, path)
        val out = doc.swap(row) { emptyList() }.map(table) { t -> t.copy(content = listOf(t.content[0].let { r -> r.copy(content = r.content.map { it.copy(type = "table_header") }) }) + t.content.drop(1)) }
        return Edited(out, Caret(table + minOf(row.last(), out.at(table).content.lastIndex) + path.last(), 0))
    }
    fun removeColumn(doc: DocNode, path: List<Int>): Edited {
        val table = path.dropLast(2)
        if (doc.at(path.dropLast(1)).content.size == 1) return removeBlock(doc, path)
        val out = doc.map(table) { t -> t.copy(content = t.content.map { r -> r.copy(content = r.content.filterIndexed { i, _ -> i != path.last() }) }) }
        return Edited(out, Caret(path.dropLast(1) + maxOf(0, path.last() - 1), 0))
    }

    /** The list entry a line is in, else its block in the page. */
    private fun DocNode.blockOf(path: Path): Path = around(path, "list_item") ?: path.take(1)

    /** Removes the block a line belongs to (the list item, the table, the decision). */
    fun removeBlock(doc: DocNode, path: List<Int>): Edited {
        val block = doc.blockOf(path)
        val index = linesOf(doc).indexOfFirst { it.path.take(block.size) == block }
        val out = doc.without(block)
        val lines = linesOf(out)
        return Edited(out, lines[minOf(index, lines.lastIndex)].let { Caret(it.path, 0) })
    }

    fun duplicateBlock(doc: DocNode, at: Caret): Edited = Edited(doc.swap(doc.blockOf(at.path)) { listOf(it, it) }, at)

    /** Swaps that block with its neighbour. */
    fun moveBlock(doc: DocNode, path: List<Int>, by: Int): Edited {
        val block = doc.blockOf(path)
        val parent = block.dropLast(1)
        val to = block.last() + by
        if (to !in doc.at(parent).content.indices) return Edited(doc, Caret(path, 0))
        val out = doc.map(parent) { p -> p.copy(content = p.content.toMutableList().apply { add(to, removeAt(block.last())) }) }
        return Edited(out, Caret(parent + to + path.drop(block.size), 0))
    }

    /* -------------------------------------------------------- Cursors on the wire */

    /** In the document a reference counts as one letter. */
    fun toDocOffset(line: Line, offset: Int): Int {
        var out = offset
        for (s in line.spans) if (s.type == "ref" && s.from < offset) out -= minOf(offset, s.to) - s.from - 1
        return out
    }
    fun toLineOffset(line: Line, docOffset: Int): Int {
        var out = docOffset
        for (s in line.spans) if (s.type == "ref" && s.from < out) out += s.to - s.from - 1
        return out.coerceAtMost(line.text.length)
    }
}
