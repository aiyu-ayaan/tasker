package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.LogEntry
import com.aiyu.tasker.engine.model.Milestone
import com.aiyu.tasker.engine.model.Task
import com.aiyu.tasker.engine.model.isDone
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.math.abs
import kotlin.math.sqrt

/** For milestones without a log: today's scope, and what is done by the times it was finished. */
fun backfillLog(ws: Workspace, m: Milestone): List<LogEntry> {
    val roots = ws.msCounted(m)
    val s = roots.sumOf { total(ws, it) }
    val done = mutableListOf<Pair<String?, Int>>()
    fun walk(t: Task) {
        if (t.isDone()) done += t.doneAt to total(ws, t) else ws.countedKids(t.id).forEach(::walk)
    }
    roots.forEach(::walk)
    var dn = done.filter { it.first == null }.sumOf { it.second }
    val log = mutableListOf(LogEntry("1970-01-01T00:00:00.000Z", s, dn))
    for ((at, p) in done.filter { it.first != null }.sortedBy { it.first }) {
        dn += p
        if (log.last().at == at) log[log.lastIndex] = log.last().copy(dn = dn) else log += LogEntry(at!!, s, dn)
    }
    return log
}

/** The log with the state of now. */
fun withNow(log: List<LogEntry>, ws: Workspace, m: Milestone, now: Instant = Instant.now()): List<LogEntry> {
    val st = milestoneStats(ws, m)
    val last = log.lastOrNull()
    return if (last != null && last.s == st.total && last.dn == st.done) log else log + LogEntry(now.toString(), st.total, st.done)
}

/** `scope` and `done` per day from `start`; the indexes count days from there. */
data class BurnupData(
    val start: LocalDate,
    val scope: List<Int>,
    val doneS: List<Int>,
    val s: Int,
    val dn: Int,
    val open: Int,
    val done: Boolean,
    val todayI: Int,
    val endI: Int,
    /** Forecast: when everything would be done. */
    val fcI: Double?,
    /** The end date. */
    val deadI: Int?,
    val maxI: Double,
    val maxV: Int,
    val added: Int,
    val removed: Int,
)

/** The curve from the start date on; without one, or if it is still to come, there is none. */
fun burnupData(
    m: Milestone,
    log: List<LogEntry>,
    velocity: Int,
    today: LocalDate = LocalDate.now(),
    zone: ZoneId = ZoneId.systemDefault(),
): BurnupData? {
    val start = m.startDate?.let { LocalDate.parse(it.take(10)) }?.takeIf { it <= today } ?: return null
    fun day(at: String) = Instant.parse(at).atZone(zone).toLocalDate()
    fun idx(d: LocalDate) = ChronoUnit.DAYS.between(start, d).toInt()
    // The last state of each day counts.
    val days = log.sortedBy { it.at }.associateBy { day(it.at) }.toSortedMap()
    fun at(d: LocalDate): LogEntry = days.headMap(d.plusDays(1)).let { if (it.isEmpty()) days.values.firstOrNull() else it.getValue(it.lastKey()) }
        ?: LogEntry("")

    val todayI = idx(today)
    val doneDay = m.doneAt?.let(::day) ?: m.endDate?.let(LocalDate::parse)
    val endI = if (m.isDone() && doneDay != null) idx(doneDay).coerceIn(0, todayI) else todayI
    val perDay = (0..endI).map { at(start.plusDays(it.toLong())) }
    val scope = perDay.map { it.s }
    val doneS = perDay.map { minOf(it.dn, it.s) }
    val open = maxOf(0, scope.last() - doneS.last())
    val fcI = if (!m.isDone() && open > 0) todayI + open.toDouble() / maxOf(1, velocity) * 7 else null
    val deadI = m.endDate?.let { idx(LocalDate.parse(it)) }
    val steps = scope.zipWithNext { a, b -> b - a }
    return BurnupData(
        start, scope, doneS, scope.last(), doneS.last(), open, m.isDone(), todayI, endI, fcI, deadI,
        maxI = maxOf(endI.toDouble(), fcI ?: 0.0, deadI?.toDouble() ?: 0.0).coerceAtLeast(1.0),
        maxV = maxOf(1, scope.max()),
        added = steps.filter { it > 0 }.sum(),
        removed = -steps.filter { it < 0 }.sum(),
    )
}

/** A cubic piece of a curve: two control points and the end. */
data class CurveTo(val x1: Double, val y1: Double, val x2: Double, val y2: Double, val x: Double, val y: Double)

/** A soft curve through the points from the first one on (Fritsch-Carlson): it never overshoots, plateaus stay flat. */
fun monotonePath(pts: List<Pair<Double, Double>>): List<CurveTo> {
    if (pts.size < 2) return emptyList()
    val sl = pts.zipWithNext { (ax, ay), (bx, by) -> (by - ay) / (bx - ax) }
    val t = DoubleArray(pts.size) { i ->
        when (i) {
            0 -> sl.first()
            pts.lastIndex -> sl.last()
            else -> if (sl[i - 1] * sl[i] <= 0) 0.0 else (sl[i - 1] + sl[i]) / 2
        }
    }
    for (i in sl.indices) {
        if (abs(sl[i]) == 0.0) {
            t[i] = 0.0
            t[i + 1] = 0.0
            continue
        }
        val a = t[i] / sl[i]
        val b = t[i + 1] / sl[i]
        val q = a * a + b * b
        if (q > 9) {
            val k = 3 / sqrt(q)
            t[i] = k * a * sl[i]
            t[i + 1] = k * b * sl[i]
        }
    }
    return pts.zipWithNext().mapIndexed { i, (a, b) ->
        val h = (b.first - a.first) / 3
        CurveTo(a.first + h, a.second + t[i] * h, b.first - h, b.second - t[i + 1] * h, b.first, b.second)
    }
}
