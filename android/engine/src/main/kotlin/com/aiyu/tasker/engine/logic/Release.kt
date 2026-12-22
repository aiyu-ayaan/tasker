package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/** Where a release stands. Not stored: it follows from its milestones and channels. */
enum class ReleaseStatus { Planned, Progress, Ready, Released }

/** All channels ticked off, and at least one there. */
private fun published(ws: Workspace, r: Release): Boolean =
    ws.releaseStages(r.id).let { s -> s.isNotEmpty() && s.all { it.doneAt != null } }

/**
 * Released: all channels are ticked off. Ready: all milestones and the tasks drawn in are done; archived milestones
 * count as done. In progress as soon as anything has begun.
 */
fun releaseStatus(ws: Workspace, r: Release): ReleaseStatus {
    if (published(ws, r)) return ReleaseStatus.Released
    val milestones = ws.releaseMilestones(r.id)
    val assigned = ws.releaseTasks(r.id)
    val archived = r.archivedMilestones.size
    if (milestones.size + archived + assigned.size > 0 && milestones.all { milestoneDone(ws, it) } && assigned.all { allDone(ws, it) }) {
        return ReleaseStatus.Ready
    }
    val begun = archived > 0 || r.archivedBonus > 0 ||
        ws.tasks.any { it.releasedIn == r.id } ||
        ws.releaseStages(r.id).any { it.doneAt != null } ||
        milestones.any { it.status == SetStatus.Progress || milestoneDone(ws, it) } ||
        assigned.any { it.status == SetStatus.Progress || doneCount(ws, it) > 0 }
    return if (begun) ReleaseStatus.Progress else ReleaseStatus.Planned
}

data class ReleaseStats(val done: Int, val total: Int)

/** The tasks of its milestones, archived ones included, and those drawn in. Bonus tasks do not count. */
fun releaseStats(ws: Workspace, r: Release): ReleaseStats {
    val ms = ws.releaseMilestones(r.id).map { milestoneStats(ws, it) }
    val assigned = ws.releaseTasks(r.id)
    return ReleaseStats(
        done = ms.sumOf { it.done } + r.archivedMilestones.sumOf { it.done } + assigned.sumOf { doneCount(ws, it) },
        total = ms.sumOf { it.total } + r.archivedMilestones.sumOf { it.total } + assigned.sumOf { total(ws, it) },
    )
}

/** Milestones of one release in the timeline; `release` null: those of the project without one. Weeks from today. */
data class ReleaseGroup(
    val projectId: String,
    val release: Release?,
    val rows: List<ScheduledMilestone>,
    val start: Double,
    val end: Double,
    val done: Boolean,
)

/** In the order in which their first milestone comes; what belongs to no release comes last in each project. */
fun releaseGroups(ws: Workspace, list: List<ScheduledMilestone>): List<ReleaseGroup> {
    val groups = list.groupBy { it.milestone.projectId to ws.releaseOf(it.milestone) }.map { (key, rows) ->
        ReleaseGroup(
            projectId = key.first,
            release = key.second,
            rows = rows,
            start = rows.minOf { it.start },
            end = rows.maxOf { if (it.late) maxOf(it.end, it.forecastEnd) else it.end },
            done = rows.all { it.isDone },
        )
    }
    return groups.map { it.projectId }.distinct().flatMap { p ->
        groups.filter { it.projectId == p }.sortedBy { it.release == null }
    }
}

/** "0.4.0 · Circus": what there is of it, else empty. */
fun releaseLabel(r: Release): String = listOf(r.name, r.title).filter { it.isNotEmpty() }.joinToString(" · ")

/** Where a milestone created in the plan goes: the topmost active release. */
fun planRelease(ws: Workspace, projectId: String): Release? = activeReleases(ws, projectId).firstOrNull()

/** The release new work goes out with: the first open one with a milestone in progress, else the first open one. */
fun activeRelease(ws: Workspace, projectId: String): Release? {
    val open = ws.releases
        .filter { it.projectId == projectId && !it.isArchived() && !published(ws, it) }
        .sortedWith(compareBy<Release> { it.order }.thenBy(idOrder) { it.id })
    return open.find { r -> ws.releaseMilestones(r.id).any { it.status == SetStatus.Progress } } ?: open.firstOrNull()
}

/** The releases whose tasks belong into the skill tree: the active one and those of the active milestones. */
fun treeReleases(ws: Workspace, projectId: String): List<Release> =
    (activeMilestones(ws, projectId).map(ws::releaseOf) + activeRelease(ws, projectId))
        .filterNotNull().filter { !it.isArchived() && !published(ws, it) }.distinctBy { it.id }

/** The id of the release a task goes out with. */
fun taskRelease(ws: Workspace, t: Task): String? =
    ws.milestoneOf(t)?.let(ws::releaseOf)?.id ?: ws.root(t).releaseId ?: t.releasedIn

/** Stamped, but in no milestone of a release. */
fun isBonus(ws: Workspace, t: Task): Boolean =
    t.releasedIn != null && ws.milestoneOf(t)?.let(ws::releaseOf) == null && ws.root(t).releaseId == null

/** `done` and `open` count tasks without stamped subtasks. */
data class ReleaseBonus(val done: Int, val open: Int, val tasks: List<Task>)

fun releaseBonus(ws: Workspace, r: Release): ReleaseBonus {
    val tasks = ws.tasks.filter { it.releasedIn == r.id && !it.isArchived() && isBonus(ws, it) }
    val stamped = tasks.mapTo(HashSet()) { it.id }
    val leaves = tasks.filter { t -> ws.kids(t.id).none { it.id in stamped } }
    val done = leaves.count { it.isDone() }
    return ReleaseBonus(done, leaves.size - done, tasks)
}
