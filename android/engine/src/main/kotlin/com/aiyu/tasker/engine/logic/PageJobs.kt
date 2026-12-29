package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Note
import com.aiyu.tasker.engine.text.Frame
import com.aiyu.tasker.engine.text.Line
import java.time.LocalDate

/**
 * What a page can do for its reader (`Note.job`). The text stays ordinary Markdown.
 * The same rules as `src/shared/pageJobs.ts`: change both.
 */
enum class PageJob(val id: String, val icon: String) {
    Links("links", "🔗"), Todo("todo", "☑️"), Meeting("meeting", "👥"), Journal("journal", "📔");

    companion object { fun of(id: String): PageJob? = entries.find { it.id == id } }
}

/** It was asked, or chosen: the page is to stay an ordinary one. */
const val PLAIN_JOB = "plain"

private const val ENOUGH = 3
private const val HABIT = 3
private const val ENTRY = "- [ ] "

private class MdLine(val text: String, val fenced: Boolean)

private val CODE_FENCE = Regex("""^\s*(`{3,}|~{3,})""")
private fun mdLines(md: String): List<MdLine> {
    var fence = ""
    return md.split('\n').map { text ->
        val mark = CODE_FENCE.find(text)?.groupValues?.get(1)
        val inside = fence.isNotEmpty()
        if (mark != null) { if (fence.isEmpty()) fence = mark else if (mark.startsWith(fence)) fence = "" }
        MdLine(text, inside || mark != null)
    }
}

private class Item(val check: String?, val text: String) { val open get() = check == null || check == " " }

private val ITEM = Regex("""^\s*(?:[-*+]|\d+[.)])[ \t]+(?:\[([ xX])](?:[ \t]+|$))?(.*)$""")
private val HEAD = Regex("""^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$""")
private fun MdLine.item(): Item? = if (fenced) null else ITEM.find(text)?.let { m -> Item(m.groups[1]?.value, m.groupValues[2]) }

data class SavedLink(val url: String, val title: String, val opened: Boolean = false)

private val NAMED_LINK = Regex("""^\[((?:[^\[\]\\]|\\.)*)]\((https?://[^\s)]+(?:\([^\s)]*\)[^\s)]*)*)\)$""", RegexOption.IGNORE_CASE)
private val BARE_LINK = Regex("""^<?(https?://[^\s<>]+)>?$""", RegexOption.IGNORE_CASE)

/** The one link a line consists of; `null` if there is anything else in it. */
fun linkOf(text: String): SavedLink? {
    val t = text.trim()
    NAMED_LINK.find(t)?.let { return SavedLink(it.groupValues[2], it.groupValues[1].replace(Regex("""\\(.)"""), "$1")) }
    return BARE_LINK.find(t)?.let { SavedLink(it.groupValues[1], "") }
}

/** The links of a page that stand in the checklist. */
fun savedLinks(md: String): List<SavedLink> = mdLines(md).mapNotNull { l ->
    val m = l.item()?.takeIf { it.check != null } ?: return@mapNotNull null
    linkOf(m.text)?.copy(opened = m.check != " ")
}

data class Checked(val done: Int, val all: Int, val open: List<String>)

/** How much of a checklist is done. */
fun checkedOf(md: String): Checked {
    val items = mdLines(md).mapNotNull { l -> l.item()?.takeIf { it.check != null && it.text.isNotBlank() } }
    val open = items.filter { it.open }.map { it.text.trim() }
    return Checked(items.size - open.size, items.size, open)
}

private fun words(s: String) = s.replace(Regex("[*_`:：]"), "").trim().lowercase()
private fun isActions(heading: String, names: List<String>) = words(heading) in listOf("action items", "actions", "next steps") + names.map(::words)

/** Calls [each] for the lines below "Action items", and for no others. */
private inline fun belowActions(lines: List<MdLine>, names: List<String>, each: (Int, Item) -> Unit) {
    var level = 0
    lines.forEachIndexed { i, l ->
        if (l.fenced) return@forEachIndexed
        val h = HEAD.find(l.text)
        if (h != null) {
            val depth = h.groupValues[1].length
            if (isActions(h.groupValues[2], names)) level = depth else if (depth <= level) level = 0
        } else if (level > 0) l.item()?.let { each(i, it) }
    }
}

private val TASK_NUMBER = Regex("""\$\d+""")

/** The entries below "Action items" that are not done and not tasks yet. [names]: what the heading may be called here; English always counts. */
fun actionItems(md: String, names: List<String> = emptyList()): List<String> = buildList {
    belowActions(mdLines(md), names) { _, it -> if (it.open && it.text.isNotBlank() && !TASK_NUMBER.containsMatchIn(it.text)) add(it.text.trim()) }
}

/** What a page is becoming; `null` as long as that is not clear. */
fun noticeJob(md: String, names: List<String> = emptyList()): PageJob? {
    val lines = mdLines(md).filter { it.text.isNotBlank() && !HEAD.containsMatchIn(it.text) }
    var links = 0; var checks = 0; var done = 0
    for (l in lines) {
        if (l.fenced) continue
        val m = l.item()
        if (linkOf(m?.text ?: l.text) != null) links++
        else if (m?.check != null && m.text.isNotBlank()) { checks++; if (!m.open) done++ }
    }
    // A page with other things in it only happens to have a list.
    fun most(n: Int) = n >= ENOUGH && n * 3 >= lines.size * 2
    return when {
        most(links) -> PageJob.Links
        actionItems(md, names).isNotEmpty() -> PageJob.Meeting
        most(checks) && done >= 2 -> PageJob.Todo
        else -> null
    }
}

/** What the last pages of a project were for, if that is always the same. An empty page offers it first. */
fun habitOf(notes: List<Note>, projectId: String): PageJob? {
    val journals = notes.filter { it.job == PageJob.Journal.id }.map { it.id }.toSet()
    val last = notes.filter { it.projectId == projectId && !it.isCanvas && it.desc.isNotBlank() && it.parentId !in journals }
        .sortedByDescending { it.updatedAt }.take(HABIT * 2)
    return PageJob.entries.find { j -> last.count { it.job == j.id } >= HABIT }
}

/* ------------------------------------------------------------ Changes */

private fun entryOf(l: SavedLink) = ENTRY + if (l.title.isEmpty()) "<${l.url}>" else "[${l.title.replace(Regex("""[\[\]\\]""")) { "\\" + it.value }}](${l.url})"

/** Makes entries of the checklist out of links that have a line to themselves. */
fun asLinkList(md: String): String {
    val out = mutableListOf<Pair<String, Boolean>>()
    for (l in mdLines(md)) {
        val m = l.item()
        // The sign of a line break at the end is not part of the address.
        val link = if (l.fenced || m?.check != null) null else linkOf((m?.text ?: l.text).removeSuffix("\\"))
        if (link == null) { out += l.text to false; continue }
        // Entries that follow each other are one list.
        if (out.lastOrNull()?.first == "" && out.getOrNull(out.size - 2)?.second == true) out.removeAt(out.lastIndex)
        out += entryOf(link) to true
    }
    return out.joinToString("\n") { it.first }
}

/** Ticks a saved link: it was opened. */
fun tickLink(md: String, url: String): String {
    val lines = mdLines(md)
    val at = lines.indexOfFirst { l -> l.item()?.let { it.check == " " && linkOf(it.text)?.url == url } == true }
    return lines.withIndex().joinToString("\n") { (i, l) -> if (i == at) l.text.replaceFirst("[ ]", "[x]") else l.text }
}

/** Puts new entries behind the last one of the checklist, or at the end. */
private fun append(md: String, entries: List<String>): String {
    if (entries.isEmpty()) return md
    val lines = mdLines(md)
    val last = lines.indexOfLast { l -> l.item()?.check != null && !l.text[0].isWhitespace() }
    if (last < 0) return md.trimEnd() + (if (md.isBlank()) "" else "\n\n") + entries.joinToString("\n") + "\n"
    val all = lines.map { it.text }.toMutableList()
    var at = last
    // An empty entry is there to be filled.
    if (lines[last].item()!!.text.isBlank()) all.removeAt(last)
    else {
        at++
        // What belongs to the last entry stands indented below it.
        while (all.getOrNull(at)?.let { it.isNotBlank() && it[0].isWhitespace() } == true) at++
    }
    all.addAll(at, entries)
    return all.joinToString("\n")
}

/** Saves links, each address once. */
fun addLinks(md: String, links: List<SavedLink>): String {
    val known = savedLinks(md).map { it.url }.toMutableSet()
    return append(md, links.filter { known.add(it.url) }.map(::entryOf))
}

fun addTodos(md: String, todos: List<String>): String = append(md, (todos - checkedOf(md).open.toSet()).map { ENTRY + it })

private val BULLET = Regex("""^\s*(?:[-*+]|\d+[.)])""")

/** The entry became a task: its number stands there instead. */
fun asTask(md: String, item: String, ref: Int, names: List<String> = emptyList()): String {
    val lines = mdLines(md)
    var at = -1
    belowActions(lines, names) { i, it -> if (at < 0 && it.open && it.text.trim() == item) at = i }
    return lines.withIndex().joinToString("\n") { (i, l) -> if (i == at) "${BULLET.find(l.text)!!.value} $$ref" else l.text }
}

/** An entry as the title of a task, without the signs of Markdown: `titleOf` in `pageJobs.ts`. */
fun taskTitle(item: String): String = item
    .replace(Regex("""!?\[([^]]*)]\([^)]*\)"""), "$1")
    .replace(Regex("""(\*\*|__|~~|`)"""), "")
    .replace(Regex("""\\([!-/:-@\[-`{-~])"""), "$1")
    .trim().take(500)

/* ------------------------------------------------------------ Journal */

private val DAY = Regex("""^\d{4}-\d\d-\d\d$""")

/** The page of today, and what was left open on the last one before it. The day is the title of its page. */
fun journalOf(notes: List<Note>, id: String, today: String = LocalDate.now().toString()): Pair<Note?, List<String>> {
    val days = notes.filter { it.parentId == id && DAY.matches(it.title) }.sortedByDescending { it.title }
    return days.find { it.title == today } to days.find { it.title < today }?.let { checkedOf(it.desc).open }.orEmpty()
}

/* ------------------------------------------------------------ Use this again */

/** `Date: 5 May` and `**Who:** Anna`: a name, and what was written behind it. */
private val LABEL = Regex("""^(\s*(?:[-*+][ \t]+)?)(\*\*|__)?([\p{L}\p{N}][^:*_\n]{0,39}):(\*\*|__)?(?:[ \t]+(.*))?$""")
private val SIGNED = Regex("^[▾▸▥] ")
private val CELL = Regex("""(?<!\\)\|(?:[^|\\]|\\.)*(?=\|)""")

/** The structure of a page without what was written: headings, names of fields, one empty entry of each list. */
fun skeleton(md: String): String {
    val out = mutableListOf<String>()
    var last = ""
    var rows = 0
    for (l in mdLines(md)) {
        val text = l.text
        if (text.isBlank()) { if (out.isNotEmpty() && out.last() != "") out += ""; continue }
        if (l.fenced) continue
        if (text.trimStart().startsWith("|")) {
            rows = if (last == "table") rows + 1 else 1
            last = "table"
            if (rows <= 2) out += text else if (rows == 3) out += text.replace(CELL, "|  ")
            continue
        }
        val label = LABEL.find(text)
        if (label != null) {
            val (lead, mark, name, end) = label.destructured
            out += "$lead$mark$name:$end"
            last = ""
            continue
        }
        val item = l.item()
        if (item != null) {
            if (SIGNED.containsMatchIn(item.text)) out += text
            else if (last != "item") { // An entry that became a task stood in a checklist.
                out += if (item.check == null && !TASK_NUMBER.matches(item.text.trim())) BULLET.find(text)!!.value.trim() else ENTRY; last = "item" }
            continue
        }
        if (HEAD.containsMatchIn(text) || text.trim() == "[TOC]" || Regex("""^\[[^]]*]\(button:""").containsMatchIn(text.trim())) out += text
        last = ""
    }
    return out.joinToString("\n").replace(Regex("\n{3,}"), "\n\n").trimEnd()
}

private fun MdLine.blank(): String? = if (fenced) null else LABEL.find(text)?.takeIf { it.groupValues[5].isBlank() }?.groupValues?.get(3)

/** The names of the fields to ask for. */
fun blanksOf(md: String): List<String> = mdLines(md).mapNotNull { it.blank() }.distinct()

/** Puts the answers behind the names. What was left out stays empty. */
fun fillBlanks(md: String, answers: Map<String, String>): String = mdLines(md).joinToString("\n") { l ->
    val answer = l.blank()?.let(answers::get)?.replace(Regex("\\s+"), " ")?.trim().orEmpty()
    if (answer.isEmpty()) l.text else "${l.text.trimEnd()} $answer"
}

/** A name with a day in it gets the day of today. */
fun titleAgain(title: String, today: String = LocalDate.now().toString()): String {
    val (y, m, d) = today.split('-')
    return title.replaceFirst(Regex("""\b\d{4}-\d\d-\d\d\b"""), today).replaceFirst(Regex("""\b\d\d\.\d\d\.\d{4}\b"""), "$d.$m.$y")
}

/* ------------------------------------------------------------ What shows */

/**
 * Done entries below the open ones of their list, or not at all with [fold]. Only what is shown is sorted: several people
 * may be writing in the text.
 */
fun doneLast(lines: List<Line>, fold: Boolean): List<Line> {
    if (fold) return lines.filter { l -> l.frames.none { it is Frame.Bullet && it.checked == true } }
    val out = mutableListOf<Line>()
    var i = 0
    while (i < lines.size) {
        val list = lines[i].path[0]
        val end = (i until lines.size).firstOrNull { lines[it].path[0] != list } ?: lines.size
        val block = lines.subList(i, end)
        // Stable: within the two halves the order of the text stays.
        out += if ((block[0].frames.firstOrNull() as? Frame.Bullet)?.checked == null) block else block.sortedBy { (it.frames.firstOrNull() as? Frame.Bullet)?.checked == true }
        i = end
    }
    return out
}
