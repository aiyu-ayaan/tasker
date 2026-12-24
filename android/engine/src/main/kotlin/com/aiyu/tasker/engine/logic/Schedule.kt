package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.time.temporal.IsoFields
import kotlin.math.floor

/** Weeks from today to a date (`2026-09-19`); negative is the past. */
fun weeksFromToday(iso: String, today: LocalDate = LocalDate.now()): Double =
    ChronoUnit.DAYS.between(today, LocalDate.parse(iso.take(10))) / 7.0

fun dateFromWeeks(weeks: Double, today: LocalDate = LocalDate.now()): LocalDate = today.plusDays(round(weeks * 7))

fun isoWeek(d: LocalDate): Int = d.get(IsoFields.WEEK_OF_WEEK_BASED_YEAR)

/** Half up, as in JavaScript. */
private fun round(x: Double): Long = floor(x + 0.5).toLong()

/** Times are weeks from today. */
data class ScheduledMilestone(
    val milestone: Milestone,
    val stats: MilestoneStats,
    /** Milestones it waits for: its own dependencies and those of its tasks. */
    val deps: List<String>,
    val start: Double,
    /** The end date if there is one, else the forecast. */
    val end: Double,
    /** The start plus the open tasks at this velocity. */
    val forecastEnd: Double,
    /** The start date was set by hand. */
    val fixed: Boolean,
    /** The end date was set by hand. */
    val fixedEnd: Boolean,
    /** Starts before what it depends on allows. */
    val early: Boolean,
    /** The forecast goes beyond the end date. */
    val late: Boolean,
    /** Place in the order, from 1. */
    val pos: Int,
    /** How many milestones in progress share the velocity, this one included; 0 if it is not one of them. */
    val sharing: Int,
) {
    val isDone: Boolean get() = stats.isDone
    val open: Int get() = stats.open
}

data class Schedule(val list: List<ScheduledMilestone>, val byId: Map<String, ScheduledMilestone>)

/** What the timeline shows: active milestones with a task or with both dates, those in the plan first. */
fun timelineMilestones(ws: Workspace): List<Milestone> {
    fun shown(m: Milestone) = !m.isArchived() && (ws.msCounted(m).isNotEmpty() || (m.startDate != null && m.endDate != null))
    return ws.plannedMilestones().filter(::shown) + ws.milestones.filter { !it.planned && shown(it) }.sortedBy { it.order }
}

/**
 * Lines up the milestones of each project one after the other and says when they are done at `velocity` tasks a week.
 * Several in progress share the velocity ([sharedFinish]); what has not begun waits for them. Projects do not push
 * each other, except through a dependency.
 */
fun schedule(
    ws: Workspace,
    velocity: Int,
    today: LocalDate = LocalDate.now(),
    milestones: List<Milestone> = ws.plannedMilestones(),
): Schedule {
    val speed = maxOf(1, velocity)
    val counted = milestones.mapTo(HashSet()) { it.id }
    val stats = milestones.associate { it.id to milestoneStats(ws, it) }
    fun waitsFor(m: Milestone, other: Milestone?) = other != null && other.id != m.id && other.id in counted && !other.isDone()

    val depsOf = milestones.associate { m ->
        val deps = LinkedHashSet<String>()
        m.deps.filterTo(deps) { id -> ws.milestone(id)?.let { it.id in counted && !it.isDone() } == true }
        // If a task waits for something in another milestone, the whole milestone waits.
        for (root in ws.msRoots(m)) for (task in listOf(root) + ws.desc(root)) for (id in task.deps) {
            val direct = ws.milestone(id)
            if (direct != null) {
                if (waitsFor(m, direct)) deps += direct.id
                continue
            }
            val dep = ws.task(id)
            if (dep == null || dep.isDone()) continue
            val other = ws.milestoneOf(dep)
            if (other != null && other.id != m.id && other.id in counted) deps += other.id
        }
        m.id to deps.toList()
    }

    val shared = HashMap<String, Double>()
    val sharing = HashMap<String, Int>()
    val busyUntil = HashMap<String, Double>()
    milestones
        .filter { it.status == SetStatus.Progress && stats.getValue(it.id).open > 0 && (it.startDate == null || weeksFromToday(it.startDate, today) <= 0) }
        .groupBy { it.projectId }
        .forEach { (projectId, list) ->
            val finish = sharedFinish(list.map { stats.getValue(it.id).open }, speed)
            list.forEachIndexed { i, m ->
                shared[m.id] = finish[i]
                sharing[m.id] = list.size
            }
            busyUntil[projectId] = finish.max()
        }

    val pending = milestones.toMutableList()
    val byId = LinkedHashMap<String, ScheduledMilestone>()
    val cursors = HashMap<String, Double>()
    while (pending.isNotEmpty()) {
        // The first whose dependencies are all placed; in a circle simply the first.
        val m = pending.find { x -> depsOf.getValue(x.id).none { d -> pending.any { it.id == d } } } ?: pending.first()
        pending.remove(m)
        val st = stats.getValue(m.id)
        val deps = depsOf.getValue(m.id)
        // An open one before it is only done when its forecast is through, whatever its end date says.
        val depEnd = deps.maxOfOrNull { d -> byId[d]?.let { if (it.isDone) it.end else maxOf(it.end, it.forecastEnd) } ?: 0.0 }?.coerceAtLeast(0.0) ?: 0.0
        val share = shared[m.id]
        val busy = busyUntil[m.projectId] ?: 0.0
        val cursor = cursors[m.projectId] ?: if (share == null) busy else 0.0

        val fixed = m.startDate != null
        val fixedEnd = m.endDate != null
        var start = m.startDate?.let { weeksFromToday(it, today) } ?: maxOf(cursor, depEnd)
        val early = fixed && deps.isNotEmpty() && start < depEnd - 1e-6
        // If it started in the past, the rest is counted from today.
        val forecastEnd = maxOf(start, 0.0) + (share ?: (st.open.toDouble() / speed))
        val end = m.endDate?.let { weeksFromToday(it, today) } ?: forecastEnd
        if (fixedEnd && !fixed) start = minOf(start, end)
        // Compared in whole days, as both are shown.
        val late = !st.isDone && fixedEnd && round(forecastEnd * 7) > round(end * 7)
        cursors[m.projectId] = maxOf(cursor, busy, if (st.isDone) end else maxOf(end, forecastEnd))
        byId[m.id] = ScheduledMilestone(m, st, deps, start, end, forecastEnd, fixed, fixedEnd, early, late, byId.size + 1, sharing[m.id] ?: 0)
    }
    return Schedule(byId.values.toList(), byId)
}

/** When several milestones in progress are done: they share the velocity evenly, and a finished one leaves its part. */
fun sharedFinish(open: List<Int>, velocity: Int): List<Double> {
    val out = MutableList(open.size) { 0.0 }
    var t = 0.0
    var level = 0
    open.indices.sortedBy { open[it] }.forEachIndexed { k, i ->
        t += (open[i] - level) * (open.size - k) / velocity.toDouble()
        level = open[i]
        out[i] = t
    }
    return out
}

/** The first day of every month on the timeline, with its place in weeks from [today]. */
fun monthStarts(from: Double, to: Double, today: LocalDate = LocalDate.now()): List<Pair<LocalDate, Double>> =
    generateSequence(dateFromWeeks(from, today).withDayOfMonth(1)) { it.plusMonths(1) }
        .map { it to ChronoUnit.DAYS.between(today, it) / 7.0 }
        .dropWhile { it.second < from }.takeWhile { it.second <= to }.toList()
