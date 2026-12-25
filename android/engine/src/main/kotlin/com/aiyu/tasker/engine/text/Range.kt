package com.aiyu.tasker.engine.text

/* A selection that reaches over several lines: from `a` to `b`, `a` before `b`. The web gets this from ProseMirror. */

/** Order of two places on a page. */
operator fun Caret.compareTo(other: Caret): Int =
    path.zip(other.path).firstOrNull { it.first != it.second }?.let { it.first.compareTo(it.second) }
        ?: if (path.size != other.path.size) path.size.compareTo(other.path.size) else offset.compareTo(other.offset)

/** Cells, the parts of a decision and the heads of columns are emptied, never taken out: their block would fall apart. */
private val Line.stays: Boolean get() = frames.lastOrNull().let { it is Frame.Cell || it is Frame.Decision } || sign > 0 && toggle == null
private val Line.textless: Boolean get() = type == "horizontal_rule" || type == "embed"

/** The tables, decisions and columns a line stands in. */
private val Line.units: List<Path> get() = frames.mapNotNull { f ->
    when (f) {
        is Frame.Cell -> f.path
        is Frame.Decision -> f.path
        is Frame.Bullet -> f.path.dropLast(1).takeIf { f.column != null }
        else -> null
    }
}

/** Takes the selected text out; what is left of the last line joins the first one. */
fun deleteRange(doc: DocNode, a: Caret, b: Caret): Edited {
    if (a.path == b.path) return Edits.replace(doc, a.path, a.offset, b.offset, "")
    val lines = linesOf(doc)
    val first = lines.indexOfFirst { it.path == a.path }
    val last = lines.indexOfFirst { it.path == b.path }
    val start = doc.at(a.path)
    val head = start.content.slice(0, start.content.snap(a.offset, false))
    val tail = doc.at(b.path).content.let { it.slice(it.snap(b.offset, true), Int.MAX_VALUE) }
    val join = !lines[first].stays && !lines[last].stays && !lines[first].textless && !lines[last].textless
    // What lies in the selection as a whole goes as a whole.
    val whole = lines.indices.flatMap { i -> lines[i].units.map { it to i } }.groupBy({ it.first }, { it.second })
        .filterValues { at -> at.first() > first && at.last() < last }
    var out = doc
    // From the end, so that the paths further up stay true.
    for (i in last downTo first + 1) {
        val line = lines[i]
        val unit = line.units.firstOrNull { it in whole }
        out = when {
            unit != null -> if (whole.getValue(unit).first() == i) out.without(unit) else out
            line.stays -> out.map(line.path) { n -> n.copy(content = if (i == last) tail else n.content.slice(0, line.sign)) }
            i == last && !join && !line.textless -> out.map(line.path) { it.copy(content = tail) }
            else -> out.drop(line.path)
        }
    }
    // Code holds letters only.
    val rest = if (!join) emptyList() else if (start.type == "code_block") listOf(DocNode("text", text = tail.joinToString("") { it.lineText })) else tail
    out = out.map(a.path) { it.copy(content = joined(head + rest)) }
    return Edited(out, Caret(a.path, head.sumOf { it.width }))
}

/** Takes a line out. The entries below it in a list move up, as an entry cannot begin with a list. */
private fun DocNode.drop(path: Path): DocNode {
    val parent = path.dropLast(1)
    if (parent.isEmpty() || path.last() != 0 || at(parent).type != "list_item" || at(parent).content.size == 1) return without(path)
    val below = at(parent).content.drop(1)
    return when {
        below[0].type == "paragraph" -> without(path)
        below.all { it.type in LISTS } -> swap(parent) { item -> item.content.drop(1).flatMap { it.content } }
        else -> map(path) { it.copy(content = emptyList()) }
    }
}

/** The selected part as Markdown, for the clipboard. */
fun rangeMarkdown(doc: DocNode, a: Caret, b: Caret): String {
    if (a.path == b.path) return aiSpot(doc, a.path, a.offset, b.offset).markdown
    val lines = linesOf(doc)
    val all = lines.map { it.path }.toSet()
    val chosen = lines.subList(lines.indexOfFirst { it.path == a.path }, lines.indexOfFirst { it.path == b.path } + 1)
    val inside = chosen.map { it.path }.toSet()
    // A table and a decision keep their shape: what is not selected in them is empty.
    val shaped = chosen.flatMap { it.frames }.mapNotNull { (it as? Frame.Cell)?.path ?: (it as? Frame.Decision)?.path }.toSet()
    fun cut(n: DocNode, path: Path): DocNode? {
        val kept = shaped.any { path.size > it.size && path.take(it.size) == it }
        if (path in all) {
            if (path !in inside) return n.copy(content = emptyList()).takeIf { kept }
            var content = n.content
            if (path == b.path) content = content.slice(0, content.snap(b.offset, true))
            if (path == a.path) content = content.slice(content.snap(a.offset, false), Int.MAX_VALUE)
            return n.copy(content = content)
        }
        val below = n.content.mapIndexedNotNull { i, c -> cut(c, path + i) }
        if (below.isEmpty()) return null
        return n.copy(content = if (n.type == "list_item" && below[0].type in LISTS) listOf(PARAGRAPH) + below else below)
    }
    return serializeMarkdown(cut(doc, emptyList()) ?: return "").trim()
}

/** The selected part of each line that has one, the sign of a toggle or column left out. */
private fun parts(doc: DocNode, a: Caret, b: Caret): List<Triple<Path, Int, Int>> = linesOf(doc).mapNotNull { l ->
    if (Caret(l.path, 0) < Caret(a.path, 0) || Caret(b.path, 0) < Caret(l.path, 0) || l.textless || l.type == "code_block") return@mapNotNull null
    val from = if (l.path == a.path) a.offset else l.sign
    val to = if (l.path == b.path) b.offset else l.text.length
    Triple(l.path, from, to).takeIf { from < to }
}

/** Bold and the like over several lines: taken away only if all of the selection has it. */
fun toggleRange(doc: DocNode, a: Caret, b: Caret, type: String): DocNode {
    val parts = parts(doc, a, b)
    val has = parts.map { (path, from, to) -> doc.at(path).content.slice(from, to).all { n -> n.marks.any { it.type == type } } }
    val all = has.all { it }
    return parts.foldIndexed(doc) { i, d, (path, from, to) -> if (has[i] && !all) d else Edits.toggleMark(d, path, from, to, type).doc }
}

fun colourRange(doc: DocNode, a: Caret, b: Caret, colour: Colour?): DocNode =
    parts(doc, a, b).fold(doc) { d, (path, from, to) -> Edits.setColour(d, path, from, to, colour).doc }
