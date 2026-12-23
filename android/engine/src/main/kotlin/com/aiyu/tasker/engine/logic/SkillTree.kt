package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/**
 * The skill tree: the work of the active milestones and the tasks in the current release as a tree. What is done
 * unlocks what waits for it.
 */

/** `Waiting`: nothing before it any more, but its subtasks come first. */
enum class SkillState { Locked, Waiting, Open, Progress, Done }

/** `implied`: no dependency, but task to subtask or milestone to task. */
data class SkillLink(val source: String, val target: String, val implied: Boolean = false)

/** Idle: the one before is missing. Lit: it is there, the target waits for more. Flow: free. Charged: also done. */
enum class LinkState { Idle, Lit, Flow, Charged }

data class SkillTree(
    /** For each milestone itself, then its tasks with their subtasks. */
    val items: List<Item>,
    val links: List<SkillLink>,
    val state: Map<String, SkillState>,
    /** Not part of the active milestones, but something there waits for it. */
    val outside: Set<String>,
    /** Archived as done. */
    val archived: Set<String>,
)

/** The first milestone this one waits for that is neither done nor put away. */
private fun msLock(ws: Workspace, m: Milestone): Milestone? =
    m.deps.firstNotNullOfOrNull { id -> ws.milestone(id)?.takeIf { !it.isArchived() && !milestoneDone(ws, it) } }

/** Archived itself or through a parent. */
private fun inArchive(ws: Workspace, t: Task): Boolean = ws.task(t.id) == null || !ws.isActive(t)

fun skillState(ws: Workspace, x: Item): SkillState = when (x) {
    is Milestone -> when {
        milestoneDone(ws, x) -> SkillState.Done
        msLock(ws, x) != null -> SkillState.Locked
        x.status == SetStatus.Progress -> SkillState.Progress
        else -> SkillState.Open
    }
    is Task -> when {
        // Archived things are only in the tree if they are done.
        x.isDone() || inArchive(ws, x) -> SkillState.Done
        isBlocked(ws, x) || ws.milestoneOf(x)?.let { msLock(ws, it) } != null -> SkillState.Locked
        x.status == SetStatus.Progress -> SkillState.Progress
        openKids(ws, x) > 0 -> SkillState.Waiting
        else -> SkillState.Open
    }
}

/** How many direct subtasks are not done. */
fun openKids(ws: Workspace, t: Task): Int = ws.kids(t.id).count { !it.isDone() }

private fun shown(ws: Workspace, x: Item): Boolean = when (x) {
    is Milestone -> !x.isArchived()
    is Task -> ws.isActive(x) && !ws.isDoc(x)
}

private fun finished(ws: Workspace, t: Task): Boolean =
    t.isDone() || ws.allKids(t.id).let { ks -> ks.isNotEmpty() && ks.all { finished(ws, it) } }

private fun subtree(ws: Workspace, t: Task, archived: Boolean): List<Task> = buildList {
    fun walk(x: Task) {
        if (!shown(ws, x) && !(archived && inArchive(ws, x) && !ws.isDoc(x) && finished(ws, x))) return
        add(x)
        (if (archived) ws.allKids(x.id) else ws.kids(x.id)).forEach(::walk)
    }
    walk(t)
}

/** The tasks that stand below a release in the plan, with everything below them. */
fun releaseTreeTasks(ws: Workspace, r: Release, archived: Boolean = false): List<Task> =
    releaseRoots(ws, r).flatMap { subtree(ws, it, archived) } +
        if (archived) ws.archivedReleaseRoots(r.id).filter { finished(ws, it) }.flatMap { subtree(ws, it, true) } else emptyList()

/** `archived`: what was archived as done stays in the tree. */
fun skillTree(ws: Workspace, projectIds: List<String>, archived: Boolean = false): SkillTree {
    val items = LinkedHashMap<String, Item>()
    for (m in projectIds.flatMap { activeMilestones(ws, it) }) {
        items[m.id] = m
        for (r in if (archived) ws.msAllRoots(m) else ws.msRoots(m)) subtree(ws, r, archived).forEach { items[it.id] = it }
    }
    for (r in projectIds.flatMap { treeReleases(ws, it) }) releaseTreeTasks(ws, r, archived).forEach { items[it.id] = it }

    // What something here waits for is shown too, else one would not see why it is locked.
    val outside = LinkedHashSet<String>()
    for (x in items.values.toList()) for (id in x.deps) {
        if (id in items) continue
        val d = ws.item(id)?.takeIf { shown(ws, it) } ?: continue
        items[id] = d
        outside += id
    }

    val deps = items.values.flatMap { x -> x.deps.filter(items::containsKey).map { Edge(it, x.id) } }
    val pairs = items.values.filterIsInstance<Task>().mapNotNull { x ->
        (x.parentId ?: x.milestoneId)?.takeIf(items::containsKey)?.let { Edge(it, x.id) }
    }
    return SkillTree(
        items = items.values.toList(),
        links = deps.map { SkillLink(it.source, it.target) } + impliedEdges(pairs, deps).map { SkillLink(it.source, it.target, true) },
        state = items.mapValues { skillState(ws, it.value) },
        outside = outside,
        archived = items.values.filter { it is Task && inArchive(ws, it) }.mapTo(LinkedHashSet()) { it.id },
    )
}

fun linkState(link: SkillLink, state: Map<String, SkillState>): LinkState {
    val s = state[link.source]
    val t = state[link.target]
    return when {
        t == SkillState.Done -> LinkState.Charged
        link.implied -> if (s == SkillState.Locked || t == SkillState.Locked) LinkState.Idle else LinkState.Flow
        s != SkillState.Done -> LinkState.Idle
        t == SkillState.Locked || t == SkillState.Waiting -> LinkState.Lit
        else -> LinkState.Flow
    }
}

sealed interface SkillStep {
    data class To(val status: SetStatus) : SkillStep
    data class Refused(val why: Refusal) : SkillStep
    /** Already at the end. */
    data object Same : SkillStep
}

/** One step further (`dir` 1) or back (-1): open, ready, in progress, done. */
fun skillStep(ws: Workspace, t: Task, dir: Int): SkillStep {
    if (dir > 0 && skillState(ws, t) == SkillState.Locked) return SkillStep.Refused(lockedWhy(ws, t))
    val all = SetStatus.entries
    val next = all[(t.status.ordinal + dir).coerceIn(all.indices)]
    if (next == t.status) return SkillStep.Same
    if (dir > 0 && next == SetStatus.Progress && openKids(ws, t) > 0) return SkillStep.Refused(waitingWhy(ws, t))
    if (next == SetStatus.Done) doneRefusal(ws, t)?.let { return SkillStep.Refused(it) }
    return SkillStep.To(next)
}

fun waitingWhy(ws: Workspace, t: Task): Refusal = Refusal.SubtasksFirst(openKids(ws, t))

/** Why a task is locked: its own note, or the first one before it that is still missing. */
fun lockedWhy(ws: Workspace, t: Task): Refusal =
    if (ownBlocked(t)) Refusal.Blocked(blockNotes(t.desc).firstOrNull { it.text.isNotEmpty() }?.text.orEmpty())
    else Refusal.Locked(blockers(ws, t).firstOrNull() ?: ws.milestoneOf(t)?.let { msLock(ws, it) })
