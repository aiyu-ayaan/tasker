package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.obj
import kotlinx.serialization.json.JsonObject

/*
 * Where something lands that is dropped on a row; the rules are those of `src/client/ui/dnd.ts`.
 * `y` is the height of the finger within that row, 0 at its top and 1 at its bottom. `null`: it cannot go there.
 */

/** `target` is what the `move` step sends. */
data class TaskDrop(val where: NoteDrop, val target: JsonObject)

fun taskDrop(ws: Workspace, id: String, row: OutlineRow, y: Float, mayEdit: (String) -> Boolean = { true }): TaskDrop? {
    val t = ws.task(id) ?: return null
    fun into(projectId: String, place: Placement): TaskDrop? {
        if (!mayEdit(projectId)) return null
        val there = t.parentId == null && !t.doc && t.projectId == projectId && container(t) == place && !inRelease(ws, t)
        if (there && containerTasks(ws, projectId, place).lastOrNull()?.id == id) return null
        return TaskDrop(NoteDrop.Into, obj(
            "parentId" to null, "milestoneId" to place.milestoneId, "groupId" to place.groupId,
            "projectId" to projectId, "doc" to false, "releaseId" to null, "index" to countIn(ws, projectId, place, id),
        ))
    }
    fun intoRelease(r: Release): TaskDrop? {
        if (!mayEdit(r.projectId) || t.releaseId == r.id) return null
        // A loose root keeps its group, everything else joins the side quests.
        val own = t.parentId == null && t.milestoneId == null && !t.doc && t.projectId == r.projectId
        return TaskDrop(NoteDrop.Into, obj(
            "parentId" to null, "milestoneId" to null, "groupId" to if (own) t.groupId else sidequestsOf(ws, r.projectId)?.id,
            "projectId" to r.projectId, "doc" to false, "releaseId" to r.id, "index" to Int.MAX_VALUE,
        ))
    }
    return when (row) {
        is OutlineRow.OfTask -> besideTask(ws, t, row.task, y, mayEdit)
        is OutlineRow.OfMilestone -> into(row.milestone.projectId, Placement(milestoneId = row.milestone.id))
        is OutlineRow.OfGroup -> into(row.projectId, row.place)
        is OutlineRow.Empty -> into(row.projectId, row.place)
        is OutlineRow.Section -> row.place?.let { into(row.projectId, it) }
        is OutlineRow.OfRelease -> intoRelease(row.release)
        is OutlineRow.ReleaseTasks -> intoRelease(row.release)
        else -> null
    }
}

private fun besideTask(ws: Workspace, t: Task, onto: Task, y: Float, mayEdit: (String) -> Boolean): TaskDrop? {
    if (onto.id == t.id || ws.ancestors(onto).any { it.id == t.id } || !mayEdit(onto.projectId)) return null
    if (y >= 0.28f && y <= 0.72f) {
        val kids = ws.kids(onto.id)
        if (kids.lastOrNull()?.id == t.id) return null
        return TaskDrop(NoteDrop.Into, obj("parentId" to onto.id, "index" to kids.count { it.id != t.id }))
    }
    val where = if (y < 0.28f) NoteDrop.Before else NoteDrop.After
    val all = siblings(ws, onto)
    val list = all.filter { it.id != t.id }
    val at = list.indexOfFirst { it.id == onto.id }
    if (at < 0) return null
    val index = at + if (where == NoteDrop.After) 1 else 0
    // Beside a root below a release it belongs to that release afterwards, otherwise to none.
    fun releaseOf(x: Task) = if (x.parentId == null && inRelease(ws, x)) x.releaseId ?: x.releasedIn else null
    val release = releaseOf(onto)
    val same = t.parentId == onto.parentId && t.projectId == onto.projectId && container(t) == container(onto) && t.doc == onto.doc && releaseOf(t) == release
    if (same && all.indexOfFirst { it.id == t.id } == index) return null
    val root = if (onto.parentId == null) arrayOf<Pair<String, Any?>>("doc" to onto.doc, "releaseId" to release) else emptyArray()
    return TaskDrop(where, obj(
        "parentId" to onto.parentId, "milestoneId" to onto.milestoneId, "groupId" to onto.groupId, "projectId" to onto.projectId,
        "index" to index, *root,
    ))
}

/** A quarter at each edge goes beside, the middle into: pages and projects. */
fun dropZone(y: Float): NoteDrop = if (y < 0.25f) NoteDrop.Before else if (y > 0.75f) NoteDrop.After else NoteDrop.Into

/** `placeNote`, without the drops that would leave the page where it is. */
fun noteDrop(notes: List<Note>, id: String, targetId: String, where: NoteDrop): NotePlace? {
    val self = notes.find { it.id == id } ?: return null
    val place = placeNote(notes, id, targetId, where) ?: return null
    if (place.parentId != self.parentId) return place
    fun ordered(list: List<Note>) = list.filter { it.parentId == self.parentId && it.projectId == self.projectId }
        .sortedWith(compareBy(Note::order).thenBy(idOrder, Note::id)).map { it.id }
    return place.takeIf { ordered(notes) != ordered(notes.map { if (it.id == id) it.copy(order = place.order) else it }) }
}

/** What changes about one project: its place in the order, and for the dropped one possibly what it lies under. */
data class ProjectChange(val id: String, val changes: Map<String, Any?>)

/** `own`: the projects one may sort. `dropProject` of the web. Empty: nothing to do, or it cannot go there. */
fun projectDrop(own: List<Project>, id: String, targetId: String, where: NoteDrop): List<ProjectChange> {
    val sorted = own.sortedBy { it.order }
    val self = sorted.find { it.id == id } ?: return emptyList()
    val target = sorted.find { it.id == targetId } ?: return emptyList()
    // Never under itself or its own sub-projects.
    if (notePath(sorted, targetId).any { it.id == id }) return emptyList()
    if (where == NoteDrop.Into) {
        if (self.parentId == targetId) return emptyList()
        return listOf(ProjectChange(id, mapOf("parentId" to targetId, "order" to (sorted.maxOf { it.order } + 1))))
    }
    val list = sorted.filter { it.id != id }.toMutableList()
    list.add(list.indexOf(target) + if (where == NoteDrop.After) 1 else 0, self)
    val moves = self.parentId != target.parentId
    if (!moves && list.map { it.id } == sorted.map { it.id }) return emptyList()
    return list.withIndex().mapNotNull { (i, p) ->
        val changes = buildMap<String, Any?> {
            if (p.order != i.toDouble()) put("order", i)
            if (p.id == id && moves) put("parentId", target.parentId)
        }
        if (changes.isEmpty()) null else ProjectChange(p.id, changes)
    }
}
