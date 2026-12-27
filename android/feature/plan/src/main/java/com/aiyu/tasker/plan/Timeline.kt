package com.aiyu.tasker.plan

import com.aiyu.tasker.ui.parts.marked
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Timeline
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import kotlin.math.ceil
import kotlin.math.floor
import kotlinx.serialization.json.JsonPrimitive

/**
 * When what will be done, at the pace set here. A bar per milestone, all on one time line.
 * From 720 dp of its own width the names stand on the left of one shared axis.
 */
@Composable
fun TimelineView(state: TaskerState, padding: PaddingValues) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    val ids = state.projectIds
    val velocity = state.settings.velocity
    val groups = remember(ws, ids, velocity) { releaseGroups(ws, schedule(ws, velocity, milestones = timelineMilestones(ws)).list.filter { it.milestone.projectId in ids }) }
    val rows = groups.flatMap { it.rows }
    val from = minOf(0.0, floor(rows.minOfOrNull { it.start } ?: 0.0)).coerceAtLeast(-12.0)
    val to = maxOf(from + 4, ceil(rows.maxOfOrNull { maxOf(it.end, it.forecastEnd) } ?: 4.0) + 1)
    // Held above both layouts: a turned or resized window stays where it was.
    val list = rememberLazyListState()
    val across = rememberScrollState()
    var placed by rememberSaveable { mutableStateOf(false) }
    val empty: @Composable () -> Unit = { EmptyState(Icons.Rounded.Timeline, stringResource(R.string.timeline_empty), stringResource(R.string.timeline_empty_hint)) }
    BoxWithConstraints {
    if (maxWidth >= 720.dp) Column(Modifier.fillMaxSize().padding(top = padding.calculateTopPadding())) {
        Pace(state, Modifier.padding(horizontal = 16.dp).widthIn(max = 480.dp), oneRow = true)
        if (rows.isEmpty()) return@Column empty()
        val axis = this@BoxWithConstraints.maxWidth - AxisStart - AxisEnd
        val week = maxOf(axis / (to - from).toFloat(), 12.dp)
        val todayAt = week * -from.toFloat()
        val density = LocalDensity.current
        // Today about a quarter in from the left, if the axis is longer than its room.
        LaunchedEffect(across.maxValue) {
            if (!placed && across.maxValue in 1 until Int.MAX_VALUE) { across.scrollTo(with(density) { (todayAt - axis / 4).roundToPx() }.coerceIn(0, across.maxValue)); placed = true }
        }
        val months = remember(from, to) { monthStarts(from, to) }
        val line = MaterialTheme.colorScheme.outlineVariant
        val now = MaterialTheme.colorScheme.primary
        // A swipe anywhere moves the axis, not only one that hits its thin strip in a row.
        Column(Modifier.weight(1f).scrollable(across, Orientation.Horizontal, reverseDirection = LocalLayoutDirection.current == LayoutDirection.Ltr).drawBehind {
            clipRect(left = AxisStart.toPx(), right = size.width - AxisEnd.toPx()) {
                fun at(w: Double) = AxisStart.toPx() + week.toPx() * (w - from).toFloat() - across.value
                for ((_, w) in months) drawLine(line, Offset(at(w), 0f), Offset(at(w), size.height), 1.dp.toPx())
                drawLine(now, Offset(at(0.0), 0f), Offset(at(0.0), size.height), 2.dp.toPx())
            }
        }) {
            Head(months, from, to, week, across)
            HorizontalDivider()
            LazyColumn(Modifier.weight(1f), list, PaddingValues(bottom = padding.calculateBottomPadding() + barRoom())) {
                for (g in groups) {
                    item("g-${g.projectId}-${g.release?.id}") { GroupHead(groupName(ws, g, ids.size > 1), g, from, to, week, across) }
                    items(g.rows, { it.milestone.id }) { x -> Line(ws, x, from, to, week, across, isBeside(state.selected, x.milestone.id), Modifier.animateItem(placementSpec = moves())) }
                }
            }
        }
    } else LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        item { Pace(state, Modifier, oneRow = false) }
        if (rows.isEmpty()) item { empty() }
        for (g in groups) {
            item("g-${g.projectId}-${g.release?.id}") {
                SectionTitle(groupName(ws, g, ids.size > 1), Modifier.padding(top = 16.dp)) {
                    if (!g.done) Small(stringResource(R.string.until, dateOf(dateFromWeeks(g.end).toString())))
                }
            }
            items(g.rows, { it.milestone.id }) { x -> Bar(ws, x, from, to, isBeside(state.selected, x.milestone.id), Modifier.animateItem(placementSpec = moves())) }
        }
    }
    }
}

private val Names = 240.dp
private val AxisStart = 16.dp + Names + 12.dp
private val AxisEnd = 16.dp

@Composable
private fun Pace(state: TaskerState, modifier: Modifier, oneRow: Boolean) {
    val shell = LocalShell.current
    val velocity = state.settings.velocity
    var pace by remember(velocity) { mutableFloatStateOf(velocity.toFloat()) }
    val label: @Composable () -> Unit = { Text(stringResource(R.string.pace, pace.toInt()), style = MaterialTheme.typography.titleMedium) }
    val slider: @Composable (Modifier) -> Unit = {
        Slider(pace, { v -> pace = v }, it, onValueChangeFinished = { shell.tasker.setSettings(mapOf("velocity" to JsonPrimitive(pace.toInt()))) }, valueRange = 1f..40f, enabled = state.account != null)
    }
    if (oneRow) Row(modifier, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) { label(); slider(Modifier.weight(1f)) }
    else Column(modifier) { label(); slider(Modifier) }
}

@Composable
private fun groupName(ws: Workspace, g: ReleaseGroup, several: Boolean): String =
    listOfNotNull(ws.project(g.projectId)?.name.takeIf { several }, g.release?.let(::releaseLabel) ?: stringResource(R.string.no_release)).joinToString(": ")

/** A part of the axis: all of them scroll together. What it says is said by the row it stands in. */
@Composable
private fun RowScope.Axis(width: Dp, across: ScrollState, content: @Composable BoxScope.() -> Unit) =
    Box(Modifier.weight(1f).horizontalScroll(across)) { Box(Modifier.width(width), content = content) }

/** The months, the weeks where there is room for their numbers, and the mark of today. */
@Composable
private fun Head(months: List<Pair<LocalDate, Double>>, from: Double, to: Double, week: Dp, across: ScrollState) {
    val locale = LocalConfiguration.current.locales[0]
    val month = remember(locale) { DateTimeFormatter.ofPattern("LLL", locale) }
    // Where a month is too narrow for both, the year stands under it.
    val tight = week < 18.dp
    val year = remember(locale, tight) { DateTimeFormatter.ofPattern(if (tight) "LLL\nyyyy" else "LLL yyyy", locale) }
    val width = week * (to - from).toFloat()
    val small = MaterialTheme.typography.labelSmall
    Row(Modifier.fillMaxWidth().padding(start = AxisStart, end = AxisEnd)) {
        Axis(width, across) {
            Column(Modifier.clearAndSetSemantics {}) {
                Box(Modifier.width(width).height(if (tight) 36.dp else 20.dp)) {
                    months.forEachIndexed { i, (day, w) ->
                        Text(day.format(if (i == 0 || day.monthValue == 1) year else month), Modifier.offset(week * (w - from).toFloat() + 4.dp), style = MaterialTheme.typography.labelLarge, maxLines = 2)
                    }
                }
                if (week >= 28.dp) Box(Modifier.width(width).height(16.dp)) {
                    val today = LocalDate.now()
                    var monday = dateFromWeeks(from).with(TemporalAdjusters.nextOrSame(DayOfWeek.MONDAY))
                    while (ChronoUnit.DAYS.between(today, monday) / 7.0 < to - 1) {
                        // The lines pass behind the numbers, not through them.
                        Text(isoWeek(monday).toString(), Modifier.offset(week * (ChronoUnit.DAYS.between(today, monday) / 7.0 - from).toFloat() + 4.dp).background(MaterialTheme.colorScheme.surface), MaterialTheme.colorScheme.onSurfaceVariant, style = small)
                        monday = monday.plusWeeks(1)
                    }
                }
                // Centred on the line.
                Text(
                    stringResource(R.string.today),
                    Modifier.padding(bottom = 4.dp).layout { m, c -> val p = m.measure(c.copy(minWidth = 0)); layout(c.maxWidth.coerceAtMost(width.roundToPx()), p.height) { p.place((week * -from.toFloat()).roundToPx() - p.width / 2, 0) } }
                        .background(MaterialTheme.colorScheme.primary, CircleShape).padding(horizontal = 8.dp, vertical = 2.dp),
                    MaterialTheme.colorScheme.onPrimary, style = small, maxLines = 1,
                )
            }
        }
    }
}

/** A release over its rows: its name, and on the axis a flag where it ends. */
@Composable
private fun GroupHead(name: String, g: ReleaseGroup, from: Double, to: Double, week: Dp, across: ScrollState) {
    val end = dateOf(dateFromWeeks(g.end).toString())
    val until = if (g.done) null else stringResource(R.string.until, end)
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp).background(MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = .6f)).heightIn(min = 40.dp).padding(start = 16.dp, end = AxisEnd)
            .clearAndSetSemantics { heading(); contentDescription = listOfNotNull(name, until).joinToString() },
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Text(name, Modifier.width(Names).padding(vertical = 4.dp), style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Axis(week * (to - from).toFloat(), across) {
            if (until == null) return@Axis
            val at = week * (g.end - from).toFloat()
            // The date stands before the flag, unless the axis begins right there.
            val before = at > 140.dp
            Row(
                Modifier.layout { m, c -> val p = m.measure(c.copy(minWidth = 0, maxWidth = Constraints.Infinity)); layout(c.maxWidth, p.height) { p.place(at.roundToPx() - if (before) p.width - 3.dp.roundToPx() else 3.dp.roundToPx(), 0) } },
                Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
            ) {
                val flag: @Composable () -> Unit = { Icon(Icons.Rounded.Flag, null, Modifier.size(16.dp), MaterialTheme.colorScheme.onSurfaceVariant) }
                if (before) { Small(until); flag() } else { flag(); Small(until) }
            }
        }
    }
}

/** A milestone of the wide timeline: its name and dates on the left, its bar on the axis. */
@Composable
private fun Line(ws: Workspace, x: ScheduledMilestone, from: Double, to: Double, week: Dp, across: ScrollState, open: Boolean, modifier: Modifier) {
    val shell = LocalShell.current
    val m = x.milestone
    val project = ws.project(m.projectId)
    val color = hexColor(project?.color)
    val late = MaterialTheme.colorScheme.error
    val status = if (x.isDone) Status.Done else ownStatus(m)
    val note = noteOf(ws, x)
    val dates = stringResource(R.string.from_to, dateOf(dateFromWeeks(x.start).toString()), dateOf(dateFromWeeks(x.end).toString()))
    // One sentence for TalkBack: name, state, dates.
    val said = listOf(titleOf(m.title), project?.name.orEmpty(), stringResource(status.label), dates, note).filter { it.isNotEmpty() }.distinct().joinToString()
    Row(
        modifier.fillMaxWidth().sharedSurface("item-${m.id}").marked(open).background(if (open) MaterialTheme.colorScheme.secondaryContainer.copy(alpha = .6f) else Color.Transparent)
            .clickable { shell.tasker.select(m.id) }.semantics { contentDescription = said }.heightIn(min = 56.dp).padding(start = 16.dp, end = AxisEnd, top = 8.dp, bottom = 8.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Column(Modifier.width(Names).clearAndSetSemantics {}, Arrangement.spacedBy(2.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                ProjectMark(project)
                StatusMark(status, size = 18.dp)
                Text(titleOf(m.title), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Small("${x.stats.done}/${x.stats.total}")
            }
            // The names column is narrow: a forecast takes a second line rather than losing its end.
            Text(note, color = if (x.late || x.early) late else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Axis(week * (to - from).toFloat(), across) {
            Canvas(Modifier.fillMaxWidth().height(24.dp).clearAndSetSemantics {}) { bars(x, from, color, late) { w -> (week.toPx() * (w - from)).toFloat() } }
        }
    }
}

/** What has passed and what is finished is pale, what is late goes on in [late]. */
private fun DrawScope.bars(x: ScheduledMilestone, from: Double, color: Color, late: Color, px: (Double) -> Float) {
    fun bar(a: Double, b: Double, c: Color, alpha: Float = 1f) { if (b > a) drawRoundRect(c, Offset(px(a), 0f), Size((px(b) - px(a)).coerceAtLeast(6f), size.height), CornerRadius(size.height / 2), alpha = alpha) }
    val start = x.start.coerceAtLeast(from)
    if (x.isDone) bar(start, x.end, color, .35f) else {
        if (x.start < 0) bar(start, minOf(0.0, x.end), color, .35f)
        bar(maxOf(x.start, 0.0), x.end, color)
        if (x.late) bar(maxOf(x.end, x.start, 0.0), x.forecastEnd, late, .6f)
    }
}

/** The small text of a milestone: what it waits for, or until when. */
@Composable
private fun noteOf(ws: Workspace, x: ScheduledMilestone): String {
    val waits = x.deps.mapNotNull { ws.milestone(it)?.title }.joinToString()
    return when {
        x.isDone -> stringResource(R.string.status_done)
        x.late -> stringResource(R.string.forecast_late, dateOf(dateFromWeeks(x.forecastEnd).toString()))
        x.open == 0 && !x.fixed && !x.fixedEnd -> stringResource(R.string.no_open_tasks)
        x.early -> stringResource(R.string.starts_early, waits)
        waits.isNotEmpty() -> stringResource(R.string.waits_until, waits, dateOf(dateFromWeeks(x.end).toString()))
        else -> stringResource(R.string.from_to, dateOf(dateFromWeeks(x.start).toString()), dateOf(dateFromWeeks(x.end).toString()))
    }
}

@Composable
private fun Bar(ws: Workspace, x: ScheduledMilestone, from: Double, to: Double, open: Boolean, modifier: Modifier) {
    val shell = LocalShell.current
    val m = x.milestone
    val color = hexColor(ws.project(m.projectId)?.color)
    val late = MaterialTheme.colorScheme.error
    val grid = MaterialTheme.colorScheme.outlineVariant
    val now = MaterialTheme.colorScheme.primary
    Column(modifier.fillMaxWidth().sharedSurface("item-${m.id}").marked(open).clip(MaterialTheme.shapes.medium).background(if (open) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent).clickable { shell.tasker.select(m.id) }.padding(vertical = 10.dp), Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            StatusMark(if (x.isDone) Status.Done else ownStatus(m), size = 18.dp)
            Text(titleOf(m.title), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Small("${x.stats.done}/${x.stats.total}")
        }
        Canvas(Modifier.fillMaxWidth().height(18.dp)) {
            fun px(w: Double) = ((w - from) / (to - from) * size.width).toFloat()
            val step = when { to - from > 60 -> 8; to - from > 26 -> 4; to - from > 13 -> 2; else -> 1 }
            var w = ceil(from); while (w <= to) { drawLine(grid, Offset(px(w), 0f), Offset(px(w), size.height)); w += step }
            bars(x, from, color, late, ::px)
            drawLine(now, Offset(px(0.0), 0f), Offset(px(0.0), size.height), 4f)
        }
        Small(noteOf(ws, x), color = if (x.late || x.early) late else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
