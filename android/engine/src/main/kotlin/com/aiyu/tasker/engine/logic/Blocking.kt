package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/** A blocker counts while it is neither done nor put away. */
private fun stillBlocks(ws: Workspace, x: Item): Boolean = when (x) {
    is Task -> !x.isDone() && ws.isActive(x)
    is Milestone -> !x.isArchived() && !milestoneDone(ws, x)
}

/** Own dependencies that still block. Tasks wait for tasks or milestones. */
fun ownBlockers(ws: Workspace, t: Task): List<Item> = t.deps.mapNotNull(ws::item).filter { stillBlocks(ws, it) }

/** `via` is the parent it comes from. */
data class InheritedBlocker(val blocker: Item, val via: Task)
/** `statusVia`: the nearest parent with a `!>` block. */
data class InheritedBlock(val deps: List<InheritedBlocker>, val statusVia: Task?)

/** What blocks the parents blocks all of their subtasks. Derived, never stored. */
fun inheritedBlock(ws: Workspace, t: Task): InheritedBlock {
    val deps = mutableListOf<InheritedBlocker>()
    val above = ws.ancestors(t).asReversed()
    for (a in above) for (b in ownBlockers(ws, a)) {
        if (b.id != t.id && b.id !in t.deps && deps.none { it.blocker.id == b.id }) deps += InheritedBlocker(b, a)
    }
    return InheritedBlock(deps, above.find(::ownBlocked))
}

fun blockers(ws: Workspace, t: Task): List<Item> = ownBlockers(ws, t) + inheritedBlock(ws, t).deps.map { it.blocker }

fun isBlocked(ws: Workspace, t: Task): Boolean =
    ownBlocked(t) || ownBlockers(ws, t).isNotEmpty() || inheritedBlock(ws, t).let { it.deps.isNotEmpty() || it.statusVia != null }

/** Whether `a` depends on `targetId`, directly or not. To keep circles out. */
fun dependsOn(ws: Workspace, a: Item, targetId: String): Boolean {
    val seen = HashSet<String>()
    fun walk(x: Item): Boolean = targetId in x.deps || x.deps.any { seen.add(it) && ws.item(it)?.let(::walk) == true }
    return walk(a)
}
