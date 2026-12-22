package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/**
 * Like `serializeMarkdown` in `src/client/design/editor/markdown.ts`. A port of `MarkdownSerializerState` of
 * prosemirror-markdown with the rules from there, so that a text comes out the same whoever saves it.
 */
fun serializeMarkdown(doc: DocNode): String = MarkdownWriter().apply { content(doc) }.out.trimEnd('\n').toString()

internal fun Map<String, JsonElement>.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
internal fun Map<String, JsonElement>.int(key: String): Int? = (this[key] as? JsonPrimitive)?.let { it.intOrNull ?: it.contentOrNull?.toDoubleOrNull()?.toInt() }
internal fun Map<String, JsonElement>.bool(key: String): Boolean? = string(key)?.toBooleanStrictOrNull()

private class Markup(var from: Int, var to: Int, val open: Boolean, val expel: Boolean)
private class Inline(val start: Boolean) { var text = ""; val markup = mutableListOf<Markup>() }

private val MIXABLE = setOf("em", "strong", "strike")
private val EXPEL = MIXABLE + "linked"

private class MarkdownWriter {
    val out = StringBuilder()
    private var delim = ""
    private var inline: Inline? = null
    private var startOfLine = true
    private var closed: DocNode? = null
    private var inTightList = false

    private fun flushClose(size: Int = 2) {
        if (closed == null) return
        if (!startOfLine) append("\n")
        repeat(size - 1) { append(delim.trimEnd() + "\n") }
        closed = null
    }

    private fun append(text: String) {
        if (text.isEmpty()) return
        inline?.let { it.text += text; return }
        out.append(text)
        startOfLine = text.last() == '\n'
    }

    private fun ensureNewLine() { if (!startOfLine) append("\n") }

    private fun write(text: String = "") {
        if (inline == null) {
            flushClose()
            if (delim.isNotEmpty() && startOfLine) append(delim)
        }
        append(text)
    }

    private fun text(text: String, escape: Boolean) {
        val i = inline
        if (i != null) { i.text += if (escape) escape(text, i.start && i.text.isEmpty()) else text; return }
        val lines = text.split('\n')
        lines.forEachIndexed { at, line ->
            write()
            append(if (escape) escape(line, false) else line)
            if (at != lines.lastIndex) append("\n")
        }
    }

    private fun wrap(delim: String, first: String, node: DocNode, f: () -> Unit) {
        val old = this.delim
        write(first)
        this.delim += delim
        f()
        this.delim = old
        closed = node
    }

    fun content(parent: DocNode) = parent.content.forEachIndexed { i, n -> render(n, parent, i) }

    private fun list(node: DocNode, delim: String, first: (Int) -> String) {
        if (closed?.type == node.type) flushClose(3) else if (inTightList) flushClose(1)
        val tight = node.attrs.bool("tight") ?: true
        val before = inTightList
        inTightList = tight
        node.content.forEachIndexed { i, child ->
            if (i > 0 && tight) flushClose(1)
            wrap(delim, first(i), node) { render(child, node, i) }
        }
        inTightList = before
    }

    private fun line(node: DocNode): String = MarkdownWriter().apply { inlines(node) }.out.toString()

    private fun render(node: DocNode, parent: DocNode, index: Int) {
        val a = node.attrs
        when (node.type) {
            "blockquote" -> wrap("> ", "> ", node) { content(node) }
            "code_block" -> {
                val text = node.content.joinToString("") { it.text.orEmpty() }
                val fence = if ("```" in text) "~~~" else "```"
                write(fence + a.string("params").orEmpty() + "\n")
                text(text, false)
                ensureNewLine()
                write(fence)
                closed = node
            }
            "table" -> {
                val rows = node.content.map { row ->
                    // Markdown knows no merged cells: the rest of the span stays empty.
                    row.content.flatMap { c -> listOf(line(c)) + List((c.attrs.int("colspan") ?: 1) - 1) { "" } }
                }
                write(tableMarkdown(rows, node.content.firstOrNull()?.content.orEmpty().map { it.attrs.string("align") }))
                closed = node
            }
            "heading" -> {
                write("#".repeat(a.int("level") ?: 3) + " ")
                inlines(node, false)
                closed = node
            }
            "horizontal_rule" -> { write("---"); closed = node }
            "bullet_list" -> list(node, "  ") { "- " }
            "ordered_list" -> {
                val start = a.int("order")?.takeIf { it != 0 } ?: 1
                list(node, "   ") { "${start + it}. " }
            }
            "list_item" -> {
                a.bool("checked")?.let { write(if (it) "[x] " else "[ ] ") }
                content(node)
            }
            "paragraph" -> { inlines(node); closed = node }
            "question" -> {
                // Questions follow each other without an empty line.
                if (parent.content.getOrNull(index - 1)?.type == "question" && closed != null) flushClose(1)
                write("- ? ")
                inlines(node, false)
                a.string("answer")?.let {
                    ensureNewLine()
                    write("  → ${it.replace(Regex("""\s*\n\s*"""), " ")}".trimEnd())
                }
                closed = node
            }
            "decision" -> {
                val date = a.string("date").orEmpty()
                val title = node.content.getOrNull(0)?.let(::line).orEmpty()
                val why = node.content.getOrNull(1)?.let(::line).orEmpty()
                write("> [!Decision${if (date.isEmpty()) "" else " $date"}]${if (title.isEmpty()) "" else " $title"}")
                if (why.isNotEmpty()) for (l in why.split('\n')) {
                    ensureNewLine()
                    write(if (l.isEmpty()) ">" else "> $l")
                }
                closed = node
            }
            "embed" -> { write("![[${a.string("kind").orEmpty()}:${a.string("name").orEmpty()}]]"); closed = node }
            "image" -> {
                val alt = a.string("alt").orEmpty().replace(Regex("""[\[\]]"""), "")
                write("![$alt](${escaped(a.string("src").orEmpty(), "()")}${title(a.string("title"))})")
            }
            "hard_break" -> if (parent.content.drop(index + 1).any { it.type != "hard_break" }) write("\n")
            "ref" -> write("$${a.int("n")}")
            "text" -> text(node.text.orEmpty(), true)
        }
    }

    private fun title(t: String?) = if (t.isNullOrEmpty()) "" else " \"${escaped(t, "\"")}\""
    private fun escaped(s: String, chars: String) = buildString { for (c in s) { if (c in chars) append('\\'); append(c) } }

    private fun open(m: DocMark) = when (m.type) { "em" -> "*"; "strong" -> "**"; "strike" -> "~~"; "linked" -> "=="; "link" -> "["; else -> "" }
    private fun close(m: DocMark) = when (m.type) {
        "linked" -> "==($${m.attrs.int("ref")})"
        "link" -> "](${escaped(m.attrs.string("href").orEmpty(), "()\"")}${title(m.attrs.string("title"))})"
        else -> open(m)
    }

    private fun marker(text: String, mark: DocMark, open: Boolean) {
        val i = inline!!
        i.markup += Markup(i.text.length, i.text.length + text.length, open, mark.type in EXPEL)
        i.text += text
    }

    private fun inlines(parent: DocNode, fromBlockStart: Boolean = true) {
        inline = Inline(fromBlockStart)
        val active = mutableListOf<DocMark>()
        for (index in 0..parent.content.size) {
            val node = parent.content.getOrNull(index)
            var marks = node?.marks.orEmpty()
            // A line break at the end of a mark is moved behind it.
            if (node?.type == "hard_break") {
                val next = parent.content.getOrNull(index + 1)
                marks = marks.filter { m -> next != null && m in next.marks && (next.type != "text" || next.text!!.any { !it.isWhitespace() }) }
            }
            val code = marks.lastOrNull()?.type == "code"
            val len = marks.size - if (code) 1 else 0
            // Marks that can be nested either way take the order that is open already.
            outer@ for (i in 0 until len) {
                val mark = marks[i]
                if (mark.type !in MIXABLE) break
                for (j in 0 until minOf(len, active.size)) {
                    if (active[j].type !in MIXABLE) break
                    if (mark == active[j]) {
                        if (i > j) marks = marks.subList(0, j) + mark + marks.subList(j, i) + marks.subList(i + 1, len)
                        else if (j > i) marks = marks.subList(0, i) + marks.subList(i + 1, j) + mark + marks.subList(j, len)
                        continue@outer
                    }
                }
            }
            var keep = 0
            while (keep < minOf(active.size, len) && marks[keep] == active[keep]) keep++
            while (keep < active.size) active.removeAt(active.lastIndex).let { marker(close(it), it, false) }
            if (node == null) break
            while (active.size < len) marks[active.size].let { active += it; marker(open(it), it, true) }
            if (code && node.type == "text") {
                val longest = Regex("`+").findAll(node.text!!).maxOfOrNull { it.value.length } ?: 0
                val ticks = "`".repeat(longest + 1)
                text(if (longest > 0) "$ticks ${node.text} $ticks" else ticks + node.text + ticks, false)
            } else render(node, parent, index)
        }
        val done = inline!!
        inline = null
        text(settle(done), false)
    }
}

/** Moves blanks out of `**bold **`, because Markdown would not read that as bold. */
private fun settle(inline: Inline): String {
    var text = inline.text
    val markup = inline.markup
    fun patch(from: Int, to: Int, insert: String) {
        text = text.substring(0, from) + insert + text.substring(to)
        val off = insert.length - (to - from)
        for (m in markup) {
            if (m.from >= from) m.from += off
            if (m.to > to) m.to += off
        }
    }
    val punctuation = Regex("""[|\p{S}\p{P}\[\]]""")
    var i = 0
    while (i < markup.size) {
        val m = markup[i++]
        var from = m.from
        var to = m.to
        if (m.expel) {
            while (i < markup.size && markup[i].from == to && markup[i].expel && markup[i].open == m.open) to = markup[i++].to
            val before = if (from > 0) text[from - 1] else ' '
            val after = if (to == text.length) ' ' else text[to]
            val spaceBefore = before.isWhitespace()
            val puncBefore = punctuation.matches(before.toString())
            val spaceAfter = after.isWhitespace()
            val puncAfter = punctuation.matches(after.toString())
            if (m.open) {
                if (spaceAfter || puncAfter && !spaceBefore && !puncBefore) {
                    var j = i
                    while (j < markup.size && markup[j].from == to) to = markup[j++].to
                    var end = to
                    while (end < text.length && text[end].isWhitespace()) end++
                    if (end > to) {
                        val space = text.substring(to, end)
                        patch(to, end, "")
                        patch(from, from, space)
                    } else patch(from, from, " ")
                }
            } else if (spaceBefore || puncBefore && !spaceAfter && !puncAfter) {
                var j = i - 1
                while (j > 0 && markup[j - 1].to == from) from = markup[--j].from
                var start = from
                while (start > 0 && text[start - 1].isWhitespace()) start--
                if (start < from) {
                    patch(to, to, text.substring(start, from))
                    patch(start, from, "")
                } else patch(to, to, " ")
            }
        } else if (m.open && text.getOrNull(from) == '[' && from > 0 && text[from - 1] == '!') {
            // A `!` right before a link would make it a picture.
            val slashes = text.substring(0, from - 1).takeLastWhile { it == '\\' }.length
            if (slashes % 2 == 0) patch(from - 1, from - 1, "\\")
        }
    }
    // Marks around nothing go.
    i = 0
    while (i < markup.size - 1) {
        var before = markup[i]
        var after = markup[i + 1]
        if (!before.open || after.open || before.to != after.from) { i++; continue }
        var start = before.from
        var end = after.to
        var a = i
        var b = i + 2
        while (a > 0 && b < markup.size) {
            before = markup[a - 1]
            after = markup[b]
            if (before.to != start || !before.open || after.from != end || after.open) break
            start = before.from
            end = after.to
            a--; b++
        }
        markup.subList(a, b).clear()
        patch(start, end, "")
        i = a
    }
    return text
}

private val W = "A-Za-z0-9_"
private val ESCAPES: List<Pair<Regex, (MatchResult) -> String>> = listOf(
    Regex("""\\(?=[!-/:-@\[-`{-~])""") to { _ -> "\\\\" },
    Regex("`") to { _ -> "\\`" },
    Regex("""(^|[^\s*])\*|\*(?=[^\s*])""") to { m -> m.value.replaceFirst("*", "\\*") },
    Regex("""(^|[^\p{L}\p{N}\s_])_|_(?=[^\p{L}\p{N}\s_]|\z)""") to { m -> m.value.replaceFirst("_", "\\_") },
    Regex("~~") to { _ -> "\\~\\~" },
    Regex("==") to { _ -> "\\=\\=" },
    Regex("(^|[^$W$])\\$(?=[1-9])") to { m -> m.groupValues[1] + "\\$" },
    Regex("""\[(?=[^\]]*]\()""") to { _ -> "\\[" },
    Regex("&(?=#?[$W]+;)") to { _ -> "\\&" },
)
private val LINE_ESCAPES: List<Pair<Regex, (MatchResult) -> String>> = listOf(
    Regex("""^(#{1,6})(?=\s|\z)""") to { m -> "\\" + m.value },
    Regex("""^[-+*](?=\s)""") to { m -> "\\" + m.value },
    Regex("^>") to { _ -> "\\>" },
    Regex("""^([0-9]+)([.)])(?=\s)""") to { m -> m.groupValues[1] + "\\" + m.groupValues[2] },
    Regex("""^!\[\[""") to { _ -> "!\\[[" },
)

/** Only what would be read as something else, so that text merely opened and saved stays the same. */
private fun escape(text: String, startOfLine: Boolean): String {
    var s = text
    for ((re, by) in ESCAPES) s = re.replace(s, by)
    if (startOfLine) for ((re, by) in LINE_ESCAPES) s = re.replace(s, by)
    return s
}

private fun tableMarkdown(rows: List<List<String>>, align: List<String?>): String {
    val width = maxOf(1, align.size, rows.maxOfOrNull { it.size } ?: 0)
    fun cell(s: String) = s.replace(Regex("""\s*\n\s*"""), " ").replace("|", "\\|").trim()
    fun line(cells: List<String>) = List(width) { cell(cells.getOrElse(it) { "" }) }.joinToString(" | ", "| ", " |")
    val rule = List(width) { when (align.getOrNull(it)) { "left" -> ":---"; "center" -> ":---:"; "right" -> "---:"; else -> "---" } }
    return (listOf(line(rows.firstOrNull().orEmpty()), rule.joinToString(" | ", "| ", " |")) + rows.drop(1).map(::line)).joinToString("\n")
}
