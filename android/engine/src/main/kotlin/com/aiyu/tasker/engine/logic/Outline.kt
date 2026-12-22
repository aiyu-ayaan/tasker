package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.OutlineFilter

/**
 * Port of `src/shared/outline.ts`: the visible rows of the plan. On top the releases with their milestones and the
 * tasks that go out with them, below the prepared milestones, the side quests, and "Ideas & tasks" (unsorted and the
 * groups). With several projects each gets a heading. The words are the app's: rows carry kinds instead of titles.
 */

/** The container of a root task; both null: unsorted. */
data class Placement(val milestoneId: String? = null, val groupId: String? = null)

/** What the heading of a section offers. */
enum class SectionAction { AddRelease, AddDraftMilestone, AddGroup, AddTask }

enum class SectionKind { Releases, Drafts, SideQuests, Ideas }

/** Shown instead of an empty section. */
enum class OutlineHint { NoReleases, NoDrafts }

sealed interface OutlineRow {
    val id: String

    data class OfProject(override val id: String, val project: Project) : OutlineRow
    /** `title` only if the side quests were renamed. `place`: where [SectionAction.AddTask] puts the task. */
    data class Section(
        override val id: String,
        val kind: SectionKind,
        val action: SectionAction,
        val projectId: String,
        val title: String? = null,
        val place: Placement? = null,
    ) : OutlineRow
    data class Hint(override val id: String, val hint: OutlineHint) : OutlineRow
    data class OfRelease(override val id: String, val release: Release) : OutlineRow
    /** Head of the tasks that go out with a release, drawn in or stamped. */
    data class ReleaseTasks(override val id: String, val release: Release, val tasks: List<Task>) : OutlineRow
    data class OfMilestone(override val id: String, val milestone: Milestone) : OutlineRow
    /** `group` is null for "Unsorted". `tasks` are its root tasks. */
    data class OfGroup(
        override val id: String,
        val group: Group?,
        val projectId: String,
        val place: Placement,
        val tasks: List<Task>,
    ) : OutlineRow
    /** An empty container. */
    data class Empty(override val id: String, val projectId: String, val place: Placement) : OutlineRow
    data class OfTask(override val id: String, val task: Task, val depth: Int) : OutlineRow
}

enum class OutlineView { Plan, Docs }

fun outline(
    ws: Workspace,
    projectIds: List<String>,
    collapsed: Map<String, Boolean>,
    filter: OutlineFilter = OutlineFilter(),
    view: OutlineView = OutlineView.Plan,
    /** Shows archived releases too. */
    archivedReleases: Boolean = false,
): List<OutlineRow> {
    val rows = mutableListOf<OutlineRow>()
    val filtering = filter.any
    val show = visibility(ws, filter)
    fun open(id: String, empty: Boolean = false) = !isCollapsed(collapsed, id, empty)
    // While filtering, a container without a hit is left out.
    fun hidden(tasks: List<Task>) = filtering && tasks.none(show)

    fun walk(task: Task, depth: Int) {
        if (!show(task)) return
        rows += OutlineRow.OfTask(task.id, task, depth)
        if (open(task.id)) for (k in ws.kids(task.id)) walk(k, depth + 1)
    }

    fun contents(tasks: List<Task>, key: String, projectId: String, place: Placement, isClosed: Boolean) {
        if (isClosed) return
        val visible = tasks.filter(show)
        if (visible.isEmpty()) {
            if (!filtering) rows += OutlineRow.Empty("empty:$key", projectId, place)
            return
        }
        for (t in visible) walk(t, 1)
    }

    fun milestoneBlock(m: Milestone) {
        val roots = ws.msRoots(m)
        if (hidden(roots)) return
        rows += OutlineRow.OfMilestone(m.id, m)
        contents(roots, m.id, m.projectId, Placement(milestoneId = m.id), !open(m.id))
    }

    fun releases(projectId: String) {
        rows += OutlineRow.Section("sec:releases:$projectId", SectionKind.Releases, SectionAction.AddRelease, projectId)
        val list = shownReleases(ws, projectId, archivedReleases)
        if (list.isEmpty() && !filtering) rows += OutlineRow.Hint("hint:releases:$projectId", OutlineHint.NoReleases)
        for (r in list) {
            val milestones = ws.releaseMilestones(r.id)
            val tasks = releaseRoots(ws, r)
            if (filtering && milestones.all { hidden(ws.msRoots(it)) } && hidden(tasks)) continue
            rows += OutlineRow.OfRelease(r.id, r)
            if (!open(r.id)) continue
            milestones.forEach(::milestoneBlock)
            if (tasks.isEmpty() || hidden(tasks)) continue
            val id = relTasksId(r.id)
            rows += OutlineRow.ReleaseTasks(id, r, tasks)
            contents(tasks, id, projectId, Placement(), !open(id))
        }
    }

    fun drafts(projectId: String) {
        rows += OutlineRow.Section("sec:drafts:$projectId", SectionKind.Drafts, SectionAction.AddDraftMilestone, projectId)
        val list = draftMilestones(ws, projectId)
        if (list.isEmpty() && !filtering) rows += OutlineRow.Hint("hint:drafts:$projectId", OutlineHint.NoDrafts)
        list.forEach(::milestoneBlock)
    }

    fun sidequests(projectId: String) {
        val g = sidequestsOf(ws, projectId) ?: return
        val tasks = groupTasks(ws, g.id).filter { !inRelease(ws, it) }
        if (hidden(tasks)) return
        val place = Placement(groupId = g.id)
        rows += OutlineRow.Section(
            "sec:sidequests:$projectId", SectionKind.SideQuests, SectionAction.AddTask, projectId, g.title.ifEmpty { null }, place,
        )
        contents(tasks, g.id, projectId, place, false)
    }

    fun box(id: String, group: Group?, projectId: String, all: List<Task>) {
        val tasks = all.filter { !inRelease(ws, it) }
        if (hidden(tasks)) return
        val place = Placement(groupId = group?.id)
        rows += OutlineRow.OfGroup(id, group, projectId, place, tasks)
        contents(tasks, id, projectId, place, !open(id, tasks.isEmpty()))
    }

    fun backlog(projectId: String) {
        rows += OutlineRow.Section("sec:ideas:$projectId", SectionKind.Ideas, SectionAction.AddGroup, projectId)
        box(unsortedId(projectId), null, projectId, unsortedTasks(ws, projectId))
        for (g in groupsOf(ws, projectId)) box(g.id, g, projectId, groupTasks(ws, g.id))
    }

    for (projectId in projectIds) {
        val project = ws.project(projectId) ?: continue
        val before = rows.size
        if (view == OutlineView.Docs) {
            for (t in docRoots(ws, projectId)) walk(t, 0)
        } else {
            releases(projectId)
            drafts(projectId)
            sidequests(projectId)
            backlog(projectId)
        }
        // The heading of a project only comes if there is something below it.
        if (projectIds.size > 1 && rows.size > before) rows.add(before, OutlineRow.OfProject(projectId, project))
    }
    return rows
}

/** A task shows if it matches or one of its subtasks does, so that the path to a hit stays. */
fun visibility(ws: Workspace, f: OutlineFilter): (Task) -> Boolean {
    if (!f.any) return { true }
    fun matches(t: Task): Boolean =
        (f.tag == null || f.tag in effectiveTags(ws, t).tags) &&
            (f.markId == null || t.markId == f.markId) &&
            (f.status == null || ownStatus(t) == f.status)
    fun show(t: Task): Boolean = matches(t) || ws.kids(t.id).any(::show)
    return ::show
}

/** Without a stored state `empty` decides: a group without tasks starts closed. */
fun isCollapsed(collapsed: Map<String, Boolean>, id: String, empty: Boolean = false): Boolean = collapsed[id] ?: empty

/** The filter chips; those of the releases and groups are their ids. */
const val CHIP_PREP = "prep"
const val CHIP_SIDE = "side"

/** Only what belongs to the chosen chips. A heading stays only if something is left below it. Empty means all. */
fun chipRows(rows: List<OutlineRow>, chips: Set<String>): List<OutlineRow> {
    if (chips.isEmpty()) return rows
    val out = mutableListOf<OutlineRow>()
    var key: String? = null
    var header: OutlineRow? = null
    var rel: String? = null
    for (r in rows) {
        when (r) {
            is OutlineRow.OfProject -> {
                out += r
                key = null
                header = null
                rel = null
                continue
            }
            is OutlineRow.Section -> {
                rel = null
                // The side quests are heading and container at once.
                if (r.kind == SectionKind.SideQuests) {
                    key = CHIP_SIDE
                    header = null
                    if (key in chips) out += r
                } else {
                    header = r
                    key = if (r.kind == SectionKind.Drafts) CHIP_PREP else null
                }
                continue
            }
            is OutlineRow.OfRelease -> {
                rel = r.id
                key = r.id
            }
            is OutlineRow.OfMilestone, is OutlineRow.ReleaseTasks -> key = rel ?: CHIP_PREP
            is OutlineRow.OfGroup -> key = r.id
            else -> {}
        }
        if (key == null || key !in chips) continue
        header?.let { out += it }
        header = null
        out += r
    }
    return out
}

/** What starts closed until one touches it: tasks with everything below done, and prepared milestones. */
fun withFolds(ws: Workspace, collapsed: Map<String, Boolean>): Map<String, Boolean> {
    val out = HashMap(collapsed)
    for (t in ws.tasks) if (t.id !in out && !t.doc && ws.kids(t.id).isNotEmpty() && allDone(ws, t)) out[t.id] = true
    for (m in ws.milestones) if (m.id !in out && !m.planned && !m.isArchived()) out[m.id] = true
    return out
}

/** "Unsorted" is no real group, but it has an id for its fold. */
fun unsortedId(projectId: String): String = "unsorted:$projectId"

/** The tasks of a release, for their fold. */
fun relTasksId(releaseId: String): String = "rt:$releaseId"

fun marksOf(ws: Workspace, projectId: String): List<Mark> =
    ws.marks.filter { it.projectId == projectId }.sortedBy { it.order }

fun plannedMilestones(ws: Workspace, projectId: String): List<Milestone> =
    ws.plannedMilestones().filter { it.projectId == projectId }

/** Created, but not in the plan yet. */
fun draftMilestones(ws: Workspace, projectId: String): List<Milestone> =
    ws.milestones.filter { it.projectId == projectId && !it.planned && !it.isArchived() }.sortedBy { it.order }

/** Not archived, the newest first. */
fun activeReleases(ws: Workspace, projectId: String): List<Release> =
    ws.releases.filter { it.projectId == projectId && !it.isArchived() }.sortedByDescending { it.order }

/** The loose tasks below a release: first those drawn in, which count, then the stamped ones. */
fun releaseRoots(ws: Workspace, r: Release): List<Task> =
    ws.releaseTasks(r.id) + if (r.isArchived()) emptyList() else ws.releaseStamped(r.id)

/** Archived releases only if asked for, or if they still hold something active. */
fun shownReleases(ws: Workspace, projectId: String, archived: Boolean): List<Release> =
    ws.releases.filter {
        it.projectId == projectId &&
            (!it.isArchived() || archived || ws.releaseMilestones(it.id).isNotEmpty() || ws.releaseTasks(it.id).isNotEmpty())
    }.sortedByDescending { it.order }

/** Whether a loose task stands below a release instead of in its group. */
fun inRelease(ws: Workspace, t: Task): Boolean {
    if (t.parentId != null || t.milestoneId != null || t.doc) return false
    if (t.releaseId != null) return ws.release(t.releaseId) != null
    return ws.release(t.releasedIn)?.isArchived() == false
}

/** The groups of a project, without the side quests. */
fun groupsOf(ws: Workspace, projectId: String): List<Group> =
    ws.groups.filter { it.projectId == projectId && it.kind == null }.sortedBy { it.order }

fun sidequestsOf(ws: Workspace, projectId: String): Group? =
    ws.groups.find { it.projectId == projectId && it.kind == "sidequest" }

fun groupTasks(ws: Workspace, groupId: String): List<Task> =
    ws.tasks.filter { it.groupId == groupId && it.parentId == null }.sortedBy { it.order }

fun docRoots(ws: Workspace, projectId: String): List<Task> =
    ws.tasks.filter { it.projectId == projectId && it.doc && it.parentId == null }.sortedBy { it.order }

/** The tasks on the same level, in order. */
fun siblings(ws: Workspace, t: Task): List<Task> {
    if (t.parentId != null) return ws.kids(t.parentId)
    ws.milestone(t.milestoneId)?.let { return ws.msRoots(it) }
    if (t.groupId != null) return groupTasks(ws, t.groupId)
    if (t.doc) return docRoots(ws, t.projectId)
    return containerTasks(ws, t.projectId, container(t))
}

fun container(t: Task): Placement = Placement(t.milestoneId, t.groupId)

/** Hangs on nothing and is no section. */
fun isLooseRoot(t: Task): Boolean = t.parentId == null && t.milestoneId == null && t.groupId == null && !t.doc

fun unsortedTasks(ws: Workspace, projectId: String): List<Task> =
    ws.tasks.filter { it.projectId == projectId && isLooseRoot(it) }.sortedBy { it.order }

/** The root tasks of a container, in order. */
fun containerTasks(ws: Workspace, projectId: String, place: Placement): List<Task> = when {
    place.milestoneId != null -> ws.milestone(place.milestoneId)?.let(ws::msRoots).orEmpty()
    place.groupId != null -> groupTasks(ws, place.groupId)
    else -> unsortedTasks(ws, projectId)
}

/** How many root tasks a container holds: the place at its end. */
fun countIn(ws: Workspace, projectId: String, place: Placement, exceptId: String? = null): Int =
    containerTasks(ws, projectId, place).count { it.id != exceptId }

/** Where the root of a task stands. A title may be empty. */
sealed interface PlaceLabel {
    data object Documentation : PlaceLabel
    data object Unsorted : PlaceLabel
    data class InMilestone(val milestone: Milestone) : PlaceLabel
    data class InGroup(val group: Group) : PlaceLabel
}

fun placeLabel(ws: Workspace, t: Task): PlaceLabel {
    val root = ws.root(t)
    if (root.doc) return PlaceLabel.Documentation
    ws.milestone(root.milestoneId)?.let { return PlaceLabel.InMilestone(it) }
    ws.group(root.groupId)?.let { return PlaceLabel.InGroup(it) }
    return PlaceLabel.Unsorted
}

/** What "Archive done" of one container would take. */
fun doneInContainer(ws: Workspace, projectId: String, place: Placement): List<Task> =
    containerTasks(ws, projectId, place).filter { !it.isArchived() && allDone(ws, it) }

data class DoneCandidates(val milestones: List<Milestone>, val tasks: List<Task>) {
    val count: Int get() = milestones.size + tasks.size
}

/** What "Archive done" would take. Tasks of a milestone that is taken go with it. Sections are never archived. */
fun doneCandidates(ws: Workspace, projectIds: List<String>): DoneCandidates {
    val inScope = projectIds.toSet()
    val milestones = ws.milestones.filter { it.projectId in inScope && !it.isArchived() && it.isDone() }
    val taken = milestones.mapTo(HashSet()) { it.id }
    val tasks = ws.tasks.filter { t ->
        t.parentId == null && !t.doc && !t.isArchived() && t.projectId in inScope && allDone(ws, t) && t.milestoneId !in taken
    }
    return DoneCandidates(milestones, tasks)
}
