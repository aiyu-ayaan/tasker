package com.aiyu.tasker.engine.text

/* What the AI gets of a page, and how its answer comes back into it. The web does it in `aiText.ts`. */

private val ONE_LINE = setOf("table_cell", "table_header", "decision_title", "decision_why")

/** What somebody asks about: a part of a line, or the page if nothing is selected. */
class AiSpot internal constructor(internal val path: List<Int>, internal val from: Int, internal val to: Int, internal val line: DocNode) {
    val isPage: Boolean get() = from == to
    val isCode: Boolean get() = line.type == "code_block"
    val markdown: String = if (from == to) "" else {
        val part = joined(line.content.slice(from, to))
        // A part of a heading goes without its sign, or the answer brings it along into the middle of the line.
        serializeMarkdown(DocNode("doc", content = listOf(if (isCode || line.type == "heading" && part == line.content) line.copy(content = part) else PARAGRAPH.copy(content = part)))).trim()
    }
}

fun aiSpot(doc: DocNode, path: List<Int>, from: Int, to: Int): AiSpot {
    val line = doc.at(path)
    return AiSpot(path, line.content.snap(from, toEnd = from == to), line.content.snap(to, toEnd = true), line)
}

/** The page, or what is above the place and the block it is in. */
fun aiPage(doc: DocNode, spot: AiSpot, upToHere: Boolean): String =
    serializeMarkdown(if (upToHere) doc.copy(content = doc.content.take(spot.path.first() + 1)) else doc).trim()

/** Others may have written above it meanwhile. */
private fun placeOf(doc: DocNode, spot: AiSpot): Path? {
    val same = linesOf(doc).map { it.path }.filter { doc.at(it) == spot.line }
    return spot.path.takeIf { it in same } ?: same.singleOrNull()
}

/** `null`: somebody has changed the line or taken it away. Their words are not written over. */
fun replaceWithAnswer(doc: DocNode, spot: AiSpot, answer: String): Edited? {
    if (spot.isPage) return null
    val path = placeOf(doc, spot) ?: return null
    val blocks = parseMarkdown(answer).content
    val lines = linesOf(DocNode("doc", content = blocks)).filter { it.text.isNotEmpty() }
    if (lines.isEmpty()) return null
    val before = spot.line.content.slice(0, spot.from)
    val after = spot.line.content.slice(spot.to, Int.MAX_VALUE)
    // One line for a part of a line: the paragraph, heading or list item around it stays what it is.
    if (spot.line.type in ONE_LINE || lines.size == 1 && lines[0].type != "code_block") {
        val parts = lines.flatMapIndexed { i, l -> listOfNotNull(DocNode("text", text = " ").takeIf { i > 0 }) + DocNode("doc", content = blocks).at(l.path).content }
        val new = if (spot.line.type in ONE_LINE) parts.map { if (it.type == "hard_break") DocNode("text", text = " ") else it } else parts
        return Edited(doc.map(path) { it.copy(content = joined(before + new + after)) }, Caret(path, (before + new).sumOf { it.width }))
    }
    // Entries for a whole entry: they take its place in the list.
    val item = path.dropLast(1)
    val list = blocks.singleOrNull()?.takeIf { it.type in LISTS }
    if (list != null && before.isEmpty() && after.isEmpty() && path.last() == 0 && item.isNotEmpty() && doc.at(item).type == "list_item") {
        val below = doc.at(item).content.drop(1)
        val items = list.content.dropLast(1) + list.content.last().let { it.copy(content = it.content + below) }
        return Edited(doc.swap(item) { items }, null)
    }
    // The first thing in an entry of a list has to be a line.
    val keep = before.isNotEmpty() || path.size > 1 && path.last() == 0 && blocks[0].type != "paragraph"
    // The spaces around what is taken out would now stand at the end and the beginning of lines.
    val head = joined(before.mapIndexed { i, n -> if (i == before.lastIndex && n.type == "text") n.copy(text = n.text!!.trimEnd()) else n })
    val tail = joined(after.mapIndexed { i, n -> if (i == 0 && n.type == "text") n.copy(text = n.text!!.trimStart()) else n })
    return Edited(doc.swap(path) { l -> listOfNotNull(l.copy(content = head).takeIf { keep }) + blocks + listOfNotNull(l.copy(content = tail).takeIf { tail.isNotEmpty() }) }, null)
}

/** Below the block it was asked for, or in place of the empty line somebody stood in. */
fun insertAnswer(doc: DocNode, spot: AiSpot, answer: String): Edited {
    val blocks = parseMarkdown(answer).content
    val top = (placeOf(doc, spot) ?: spot.path).first().coerceAtMost(doc.content.lastIndex)
    val at = if (doc.content[top] == PARAGRAPH) top else top + 1
    val out = doc.copy(content = doc.content.take(at) + blocks + doc.content.drop(top + 1))
    return Edited(out, linesOf(out).lastOrNull { it.path.first() == at + blocks.size - 1 }?.let { Caret(it.path, it.text.length) })
}
