package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Note
import com.aiyu.tasker.engine.model.Project
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/** `note` is a page, or a project with its sub-projects. */
data class TreeNode<T>(val note: T, val kids: List<TreeNode<T>>)

/** A line of Markdown as the words one reads. */
private val unmark = listOf(
    Regex("""[ \t]+#+[ \t]*$""") to "",
    Regex("""!\[[^\]]*\]\([^)]*\)""") to "",
    Regex("""\[([^\]]*)\]\([^)]*\)""") to "$1",
    Regex("""==([^\n]*?)==\(\$\d+\)""") to "$1",
    Regex("""\${'$'}`([^`]*)`\${'$'}""") to "$1",
    Regex("""(?<!\\)`""") to "",
    // Emphasis only around words: snake_case keeps its underscores.
    Regex("""(^|[^\p{L}\p{N}\\])(\*{1,3}|_{1,3}|~~)(?=\S)(.*?[^\s\\])\2(?![\p{L}\p{N}])""") to "$1$3",
    Regex("""\\([!-/:-@\[-`{-~])""") to "$1",
)
private val fenceMark = Regex("""^ {0,3}(`{3,}|~{3,})""")
private val headingLine = Regex("""^ {0,3}#{1,6}[ \t]+(.*)""")

/** The words of the first heading outside code blocks; "" without one. `headingOf` in `notes.ts` is the same. */
fun headingOf(md: String): String {
    var fence = ""
    for (line in md.lineSequence()) {
        val mark = fenceMark.find(line)?.groupValues?.get(1)
        if (mark != null) {
            if (fence.isEmpty()) fence = mark else if (mark.startsWith(fence)) fence = ""
            continue
        }
        val text = if (fence.isEmpty()) headingLine.find(line)?.groupValues?.get(1) else null
        val name = unmark.fold(text ?: continue) { s, (find, keep) -> s.replace(find, keep) }.trim()
        if (name.isNotEmpty()) return name.take(500)
    }
    return ""
}

/** Pages as they are called: one without a name of its own goes by its first heading, if the person wants that. */
fun named(notes: List<Note>, fromHeading: Boolean): List<Note> =
    if (fromHeading) notes.map { if (it.title.isEmpty()) it.copy(title = headingOf(it.desc)) else it } else notes

@JvmName("notesTree")
fun noteTree(notes: List<Note>): List<TreeNode<Note>> = tree(notes, Note::id, Note::parentId, Note::order)
@JvmName("projectsTree")
fun noteTree(projects: List<Project>): List<TreeNode<Project>> = tree(projects, Project::id, Project::parentId, Project::order)

/** From the top page down to this one; empty if it does not exist. */
@JvmName("notesPath")
fun notePath(notes: List<Note>, id: String?): List<Note> = path(notes, id, Note::id, Note::parentId)
@JvmName("projectsPath")
fun notePath(projects: List<Project>, id: String?): List<Project> = path(projects, id, Project::id, Project::parentId)

/** Things whose parent is missing stand at the top, so that none is ever hidden. */
private fun <T> tree(list: List<T>, id: (T) -> String, parent: (T) -> String?, order: (T) -> Double): List<TreeNode<T>> {
    val known = list.mapTo(HashSet(), id)
    val under = list.sortedWith(compareBy(order).thenBy(idOrder, id)).groupBy { parent(it)?.takeIf(known::contains) }
    fun build(p: String?): List<TreeNode<T>> = under[p].orEmpty().map { TreeNode(it, build(id(it))) }
    return build(null)
}

private fun <T> path(list: List<T>, start: String?, id: (T) -> String, parent: (T) -> String?): List<T> {
    val byId = list.associateBy(id)
    val out = ArrayDeque<T>()
    var at = byId[start]
    while (at != null && at !in out) {
        out.addFirst(at)
        at = byId[parent(at)]
    }
    return out
}

/** Pages for the picker: those of this project first, then the ones whose title begins with the words. */
fun searchPages(notes: List<Note>, query: String, projectId: String, self: String?, max: Int = 8): List<Note> {
    val q = query.trim()
    return notes.filter { it.id != self && it.title.contains(q, ignoreCase = true) }
        .sortedWith(compareBy<Note> { (if (it.projectId == projectId) 0 else 2) + if (it.title.startsWith(q, ignoreCase = true)) 0 else 1 }.thenByDescending { it.updatedAt })
        .take(max)
}

enum class NoteDrop { Before, After, Into }
data class NotePlace(val parentId: String?, val order: Double)

/** Where a page ends up when dropped on another; `null` if it cannot go there. */
fun placeNote(notes: List<Note>, id: String, targetId: String, where: NoteDrop): NotePlace? {
    val target = notes.find { it.id == targetId } ?: return null
    val self = notes.find { it.id == id } ?: return null
    if (target.projectId != self.projectId || notePath(notes, targetId).any { it.id == id }) return null
    val parentId = if (where == NoteDrop.Into) target.id else target.parentId
    val kids = notes.filter { it.parentId == parentId && it.projectId == self.projectId && it.id != id }
        .sortedWith(compareBy(Note::order).thenBy(idOrder, Note::id))
    val index = if (where == NoteDrop.Into) kids.size else kids.indexOf(target) + if (where == NoteDrop.After) 1 else 0
    return NotePlace(parentId, orderBetween(kids.getOrNull(index - 1)?.order, kids.getOrNull(index)?.order))
}

/** A place between two neighbours. */
internal fun orderBetween(before: Double?, after: Double?): Double = when {
    before == null -> if (after == null) 0.0 else after - 1
    after == null -> before + 1
    else -> (before + after) / 2
}

/** `ago` counts whole days back from today. */
data class NoteDay(val day: LocalDate, val ago: Int, val notes: List<Note>)

/** The pages by the local day they were last edited, newest first. */
fun notesByDay(notes: List<Note>, today: LocalDate = LocalDate.now(), zone: ZoneId = ZoneId.systemDefault()): List<NoteDay> =
    notes.sortedByDescending { it.updatedAt }
        .groupBy { n -> runCatching { Instant.parse(n.updatedAt).atZone(zone).toLocalDate() }.getOrDefault(today) }
        .map { (day, list) -> NoteDay(day, ChronoUnit.DAYS.between(day, today).toInt(), list) }

/** Which pages mention a task or milestone, by its number. Counts anew each time: remember the result. */
fun notesByRef(notes: List<Note>): Map<Int, List<Note>> {
    val map = LinkedHashMap<Int, MutableList<Note>>()
    for (note in notes) for (ref in refsIn(note.desc).toSet()) map.getOrPut(ref) { mutableListOf() }.add(note)
    return map
}
