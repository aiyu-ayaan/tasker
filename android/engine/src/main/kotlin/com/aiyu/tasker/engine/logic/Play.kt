package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/** Why a task may not go to a status. */
sealed interface Refusal {
    /** It has subtasks; those are worked on instead. */
    data object HasSubtasks : Refusal
    data object WaitsForOthers : Refusal
    data object NotReady : Refusal
    /** Subtasks and checklist items still open below. */
    data class OpenBelow(val count: Int) : Refusal
    /** Subtasks come first. */
    data class SubtasksFirst(val count: Int) : Refusal
    /** A `!>` block; `reason` may be empty. */
    data class Blocked(val reason: String) : Refusal
    /** `by` has to be finished first. */
    data class Locked(val by: Item?) : Refusal
}

/** Not planned to the end: open, or ready with something open below. */
fun notReady(ws: Workspace, t: Task): Boolean =
    t.status == SetStatus.Open || (t.status == SetStatus.Ready && implicitStatus(ws, t) == Status.Open)

/** The milestones in progress of a project, those in the plan first and in its order. */
fun activeMilestones(ws: Workspace, projectId: String): List<Milestone> =
    ws.milestones
        .filter { it.projectId == projectId && it.status == SetStatus.Progress && !it.isArchived() }
        .sortedWith(compareByDescending<Milestone> { it.planned }.thenBy { if (it.planned) it.qorder else it.order })

fun sidequestRoots(ws: Workspace, projectId: String): List<Task> =
    sidequestsOf(ws, projectId)?.let { g -> groupTasks(ws, g.id).filter { !it.doc && !it.isArchived() } }.orEmpty()

/** Why a task may not go into work; `null`: it may. */
fun playRefusal(ws: Workspace, t: Task): Refusal? = when {
    t.isDone() -> null
    ws.kids(t.id).isNotEmpty() -> Refusal.HasSubtasks
    isBlocked(ws, t) -> Refusal.WaitsForOthers
    notReady(ws, t) -> Refusal.NotReady
    else -> null
}

/** Why a task may not be done. */
fun doneRefusal(ws: Workspace, t: Task): Refusal? {
    val cl = checklist(t.desc)
    val open = openKids(ws, t) + cl.total - cl.done
    return if (open > 0) Refusal.OpenBelow(open) else null
}

data class WorkNow(val now: List<Task>, val next: List<Task>)

/** For the overview: what is being worked on, and what can be started next, in the order of the plan. */
fun workNow(ws: Workspace, projectIds: List<String>, max: Int): WorkNow {
    val inScope = projectIds.toSet()
    val plan = ws.plannedMilestones().sortedByDescending { it.status == SetStatus.Progress }
    val place = plan.withIndex().associate { it.value.id to it.index }
    val order = compareBy<Task>({ if (it.status == SetStatus.Ready) 0 else 1 }, { place[ws.milestoneOf(it)?.id] ?: plan.size }, { if (it.prio == 0) 4 else it.prio })
    val single = ws.tasks
        .filter { it.projectId in inScope && !it.isDone() && ws.isActive(it) && !ws.isDoc(it) && ws.kids(it.id).isEmpty() }
        .sortedWith(order)
    return WorkNow(
        now = single.filter { it.status == SetStatus.Progress },
        next = single.asSequence()
            .filter { it.status != SetStatus.Progress && !isBlocked(ws, it) && implicitStatus(ws, it) != Status.Unclear }
            .take(max).toList(),
    )
}
