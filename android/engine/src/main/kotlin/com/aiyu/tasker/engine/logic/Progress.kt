package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import kotlin.math.roundToInt

/** Counts tasks: one without subtasks is 1, one with subtasks is their sum. */
fun total(ws: Workspace, t: Task): Int = ws.countedKids(t.id).let { ks -> if (ks.isEmpty()) 1 else ks.sumOf { total(ws, it) } }

/** Of these, how many are done. */
fun doneCount(ws: Workspace, t: Task): Int = if (t.isDone()) total(ws, t) else ws.countedKids(t.id).sumOf { doneCount(ws, it) }

/** Done, or made only of subtasks that are. */
fun allDone(ws: Workspace, t: Task): Boolean =
    t.isDone() || ws.countedKids(t.id).let { ks -> ks.isNotEmpty() && ks.all { allDone(ws, it) } }

/** For the bars: done tasks count in full, open ones by their own checklist. */
fun progressUnits(ws: Workspace, t: Task): Double {
    if (t.isDone()) return total(ws, t).toDouble()
    val kids = ws.countedKids(t.id)
    if (kids.isNotEmpty()) return kids.sumOf { progressUnits(ws, it) }
    val own = checklist(t.desc)
    return if (own.total > 0) own.done.toDouble() / own.total else 0.0
}

fun progressPct(ws: Workspace, t: Task): Int = (progressUnits(ws, t) / total(ws, t) * 100).roundToInt()

/**
 * `open` is 0 for a milestone set to done. `count`: root tasks. `isDone`: its status. `tasksDone`: all of its tasks
 * are, whatever its status.
 */
data class MilestoneStats(val total: Int, val done: Int, val open: Int, val count: Int, val isDone: Boolean, val tasksDone: Boolean)

fun milestoneStats(ws: Workspace, m: Milestone): MilestoneStats {
    val roots = ws.msCounted(m)
    val tot = roots.sumOf { total(ws, it) }
    val dn = roots.sumOf { doneCount(ws, it) }
    return MilestoneStats(
        total = tot,
        done = dn,
        open = if (m.isDone()) 0 else tot - dn,
        count = roots.size,
        isDone = m.isDone(),
        tasksDone = roots.isNotEmpty() && roots.all { allDone(ws, it) },
    )
}

/** Done as far as dependencies go: set to done, or all of its tasks are. */
fun milestoneDone(ws: Workspace, m: Milestone): Boolean =
    m.isDone() || ws.msCounted(m).let { roots -> roots.isNotEmpty() && roots.all { allDone(ws, it) } }

fun milestoneProgressPct(ws: Workspace, m: Milestone): Int {
    if (m.isDone()) return 100
    val roots = ws.msCounted(m)
    if (roots.isNotEmpty()) return (roots.sumOf { progressUnits(ws, it) } / roots.sumOf { total(ws, it) } * 100).roundToInt()
    val own = checklist(m.desc)
    return if (own.total > 0) (own.done * 100.0 / own.total).roundToInt() else 0
}

/** One piece of the bar: an item of the own checklist, or a task without subtasks. */
sealed interface Segment {
    data class Check(val done: Boolean) : Segment
    data class OfTask(val status: Status) : Segment
}

/** In the order of the tree; the bar sorts them. */
fun statusSegments(ws: Workspace, x: Item): List<Segment> = buildList {
    checklistStates(x.desc).mapTo(this) { Segment.Check(it) }
    fun walk(t: Task) {
        val kids = ws.countedKids(t.id)
        if (kids.isNotEmpty()) kids.forEach(::walk) else add(Segment.OfTask(ownStatus(t)))
    }
    when (x) {
        is Milestone -> ws.msCounted(x)
        is Task -> ws.countedKids(x.id)
    }.forEach(::walk)
}
