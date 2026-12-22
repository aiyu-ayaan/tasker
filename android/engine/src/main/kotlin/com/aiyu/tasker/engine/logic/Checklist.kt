package com.aiyu.tasker.engine.logic

/** Markdown checklists: `- [ ]` open, `- [x]` done. Lines in code blocks do not count. */
val CHECK_RE = Regex("""^(\s*(?:[-*+]|[0-9]+[.)])\s+\[)( |x|X)(\])""")

/** The numbers of all checklist lines, in order. */
internal fun checklistLines(lines: List<String>): List<Int> = buildList {
    outsideCode(lines) { i, line -> if (CHECK_RE.containsMatchIn(line)) add(i) }
}

private fun lineDone(line: String): Boolean = CHECK_RE.find(line)?.groupValues?.get(2) != " "

data class ChecklistCount(val total: Int, val done: Int)

fun checklist(s: String?): ChecklistCount {
    if (s == null || '[' !in s) return ChecklistCount(0, 0)
    val lines = s.split('\n')
    val at = checklistLines(lines)
    return ChecklistCount(at.size, at.count { lineDone(lines[it]) })
}

/** Whether each item is done, in order. */
internal fun checklistStates(s: String): List<Boolean> {
    if ('[' !in s) return emptyList()
    val lines = s.split('\n')
    return checklistLines(lines).map { lineDone(lines[it]) }
}

/** Switches the n-th item. */
fun toggleChecklistItem(s: String, n: Int): String {
    val lines = s.split('\n').toMutableList()
    val i = checklistLines(lines).getOrNull(n) ?: return s
    val m = CHECK_RE.find(lines[i])!!
    val at = m.groupValues[1].length
    lines[i] = lines[i].replaceRange(at, at + 1, if (m.groupValues[2] == " ") "x" else " ")
    return lines.joinToString("\n")
}

/** What can become a subtask: `from` and `to` are lines (`to` exclusive), `lead` stands before the reference. */
sealed interface Convertible {
    val n: Int
    val from: Int
    val to: Int
    val lead: String
    val title: String
    val desc: String
}

/** An item with everything indented below it. `top`: in no other item. */
data class ChecklistItem(
    override val n: Int,
    override val from: Int,
    override val to: Int,
    val done: Boolean,
    val top: Boolean,
    override val lead: String,
    override val title: String,
    override val desc: String,
) : Convertible

private fun expandLead(line: String): String {
    val end = line.indexOfFirst { it != ' ' && it != '\t' }.let { if (it < 0) line.length else it }
    return line.substring(0, end).replace("\t", "    ") + line.substring(end)
}

fun checklistItems(s: String?): List<ChecklistItem> {
    val lines = s.orEmpty().split('\n')
    var reach = -1
    return checklistLines(lines).mapIndexed { n, from ->
        val line = lines[from]
        val m = CHECK_RE.find(line)!!
        val to = endOfItem(lines, from)
        val body = lines.subList(from + 1, to).map { if (it.isBlank()) "" else expandLead(it) }
        // The inside of a code block does not count for the common indentation.
        var inCode: String? = null
        val widths = mutableListOf<Int>()
        for (l in body) {
            if (inCode == null && l.isNotEmpty()) widths += indentOf(l)
            fenceOf(l)?.let { f -> inCode = if (inCode == f) null else inCode ?: f }
        }
        val cut = widths.minOrNull() ?: 0
        val desc = body.joinToString("\n") { it.substring(minOf(cut, indentOf(it))) }.trim('\n')
        val top = from >= reach
        if (top) reach = to
        ChecklistItem(n, from, to, m.groupValues[2] != " ", top, m.groupValues[1].dropLast(1), line.substring(m.value.length).trim(), desc)
    }
}

/** What becomes subtasks: without a choice all open items of the top level, else those named. */
fun convertibleItems(s: String?, which: List<Int>? = null): List<ChecklistItem> =
    checklistItems(s)
        .filter { !it.done && (it.title.isNotEmpty() || it.desc.isNotEmpty()) && (if (which != null) it.n in which else it.top) }
        .outermost()

/** What is inside another chosen part goes with that one. */
private fun <T : Convertible> List<T>.outermost(): List<T> = filter { x -> none { it !== x && it.from < x.from && x.from < it.to } }

/** A heading with everything up to the next one of the same or a higher level. */
data class HeadingSection(
    override val n: Int,
    override val from: Int,
    override val to: Int,
    val level: Int,
    override val title: String,
    override val desc: String,
) : Convertible {
    override val lead: String get() = "- "
}

private val HEADING_RE = Regex("""^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$""")

/** All headings outside of code blocks and checklist items. */
fun headingSections(s: String?): List<HeadingSection> {
    if (s == null || '#' !in s) return emptyList()
    val lines = s.split('\n')
    val items = checklistItems(s)
    val heads = mutableListOf<Triple<Int, Int, String>>()
    outsideCode(lines) { i, line ->
        val m = HEADING_RE.find(line) ?: return@outsideCode
        if (items.none { it.from < i && i < it.to }) heads += Triple(i, m.groupValues[1].length, m.groupValues[2].trim())
    }
    return heads.mapIndexed { n, (from, level, title) ->
        var to = heads.find { it.first > from && it.second <= level }?.first ?: lines.size
        while (to > from + 1 && lines[to - 1].isBlank()) to--
        HeadingSection(n, from, to, level, title, lines.subList(from + 1, to).joinToString("\n").trimStart('\n'))
    }
}

fun convertibleSections(s: String?, which: List<Int>): List<HeadingSection> =
    headingSections(s).filter { it.title.isNotEmpty() && it.n in which }.outermost()

/** Puts a reference to the new subtask in the place of each part: `- $123`. */
fun replaceItems(s: String, done: List<Pair<Convertible, Int>>): String {
    var lines = s.split('\n')
    for ((item, ref) in done.sortedByDescending { it.first.from }) {
        lines = lines.take(item.from) + "${item.lead}$$ref" + lines.drop(item.to)
    }
    return lines.joinToString("\n")
}
