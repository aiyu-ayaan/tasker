package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.JsonElement

/* Moving about in the tree of a page, and in the letters of a line. */

internal typealias Path = List<Int>

internal val CONTAINERS = setOf("list_item", "bullet_list", "ordered_list", "blockquote")
internal val LISTS = setOf("bullet_list", "ordered_list")

internal fun DocNode.at(path: Path): DocNode = path.fold(this) { n, i -> n.content[i] }

/** Puts something else, or several, in the place of the node at `path`. */
internal fun DocNode.swap(path: Path, by: (DocNode) -> List<DocNode>): DocNode {
    val i = path.first()
    val new = if (path.size == 1) by(content[i]) else listOf(content[i].swap(path.drop(1), by))
    return copy(content = content.subList(0, i) + new + content.subList(i + 1, content.size))
}
internal fun DocNode.map(path: Path, by: (DocNode) -> DocNode): DocNode = if (path.isEmpty()) by(this) else swap(path) { listOf(by(it)) }

/** Takes a node out, and what would be left empty around it. */
internal fun DocNode.without(path: Path): DocNode {
    val parent = path.dropLast(1)
    if (parent.isNotEmpty() && at(parent).let { it.type in CONTAINERS && it.content.size == 1 }) return without(parent)
    return swap(path) { emptyList() }.let { if (it.content.isEmpty()) it.copy(content = listOf(PARAGRAPH)) else it }
}

/** The path to the nearest node around `path` (or at it) of one of these types. */
internal fun DocNode.around(path: Path, vararg types: String): Path? =
    (path.size downTo 1).map { path.take(it) }.firstOrNull { at(it).type in types }

internal fun Path.moved(by: Int): Path = dropLast(1) + (last() + by)

/* ------------------------------------------------------------ Letters */

/** How much room something takes in [Line.text]. */
internal val DocNode.width: Int get() = when (type) {
    "text" -> text!!.length
    "ref" -> "$${attrs.int("n")}".length
    else -> 1
}
internal val DocNode.lineText: String get() = when (type) {
    "text" -> text!!
    "ref" -> "$${attrs.int("n")}"
    "hard_break" -> "\n"
    else -> "\uFFFC"
}
internal val DocNode.length: Int get() = content.sumOf { it.width }

/** Part of a line. What is cut through and has no letters (a reference) is in it. */
internal fun List<DocNode>.slice(from: Int, to: Int): List<DocNode> {
    var at = 0
    return mapNotNull { n ->
        val start = at
        at += n.width
        if (at <= from || start >= to) null
        else if (n.type == "text") n.copy(text = n.text!!.substring(maxOf(0, from - start), minOf(n.width, to - start)))
        else n
    }
}

/** A place inside a reference moves to its end, or to its start. */
internal fun List<DocNode>.snap(offset: Int, toEnd: Boolean): Int {
    var at = 0
    for (n in this) {
        if (n.type == "ref" && offset > at && offset < at + n.width) return if (toEnd) at + n.width else at
        at += n.width
    }
    return offset.coerceIn(0, at)
}

/* ------------------------------------------------------------ Lines */

/** The page line by line, as the editor shows it. */
fun linesOf(doc: DocNode): List<Line> {
    val out = mutableListOf<Line>()
    fun walk(n: DocNode, path: Path, frames: List<Frame>) {
        fun each(frame: (Int, DocNode) -> Frame?) = n.content.forEachIndexed { i, c -> walk(c, path + i, frames + listOfNotNull(frame(i, c))) }
        when (n.type) {
            "doc" -> each { _, _ -> null }
            "blockquote" -> isCallout(n.content.first().content.joinToString("") { it.lineText }).let { callout -> each { _, _ -> Frame.Quote(callout) } }
            "bullet_list", "ordered_list" -> isColumns(n).let { columns -> n.content.forEachIndexed { i, item ->
                val number = if (n.type == "ordered_list") (n.attrs.int("order") ?: 1) + i else null
                item.content.forEachIndexed { j, c ->
                    walk(c, path + i + j, frames + Frame.Bullet(number, item.attrs.bool("checked"), j == 0, path + i, i.takeIf { columns }))
                }
            } }
            "table" -> n.content.forEachIndexed { r, row ->
                row.content.forEachIndexed { c, cell ->
                    walk(cell, path + r + c, frames + Frame.Cell(r, c, row.content.size, cell.type == "table_header", cell.attrs.string("align"), path))
                }
            }
            "decision" -> each { _, c -> Frame.Decision(n.attrs.string("date").orEmpty(), c.type == "decision_why", path) }
            else -> out += Line(path, n.type, n.attrs, n.content.joinToString("") { it.lineText }, spansOf(n.content), frames)
        }
    }
    walk(doc, emptyList(), emptyList())
    return out
}

private fun spansOf(nodes: List<DocNode>): List<Span> {
    val done = mutableListOf<Span>()
    val open = mutableListOf<Span>()
    var at = 0
    for (n in nodes) {
        val end = at + n.width
        val marks: List<Pair<String, Map<String, JsonElement>>> = n.marks.map { it.type to it.attrs }
        val (stay, close) = open.partition { it.type to it.attrs in marks }
        done += close
        open.clear()
        stay.mapTo(open) { it.copy(to = end) }
        marks.filter { m -> stay.none { it.type to it.attrs == m } }.mapTo(open) { Span(at, end, it.first, it.second) }
        if (n.type == "ref" || n.type == "image") done += Span(at, end, n.type, n.attrs)
        at = end
    }
    return (done + open).sortedBy { it.from }
}
