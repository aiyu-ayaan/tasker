package com.aiyu.tasker.plan

import androidx.compose.foundation.background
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

/** When what will be done, at the pace set here. A bar per milestone, all on one time line. */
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
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        item {
            var pace by remember(velocity) { mutableFloatStateOf(velocity.toFloat()) }
            Column {
                Text(stringResource(R.string.pace, pace.toInt()), style = MaterialTheme.typography.titleMedium)
                Slider(pace, { pace = it }, onValueChangeFinished = { shell.tasker.setSettings(mapOf("velocity" to JsonPrimitive(pace.toInt()))) }, valueRange = 1f..40f, enabled = state.account != null)
            }
        }
        if (rows.isEmpty()) item { EmptyState(Icons.Rounded.Timeline, stringResource(R.string.timeline_empty), stringResource(R.string.timeline_empty_hint)) }
        for (g in groups) {
            item("g-${g.projectId}-${g.release?.id}") {
                SectionTitle(listOfNotNull(ws.project(g.projectId)?.name.takeIf { ids.size > 1 }, g.release?.let(::releaseLabel) ?: stringResource(R.string.no_release)).joinToString(": "), Modifier.padding(top = 16.dp)) {
                    if (!g.done) Small(stringResource(R.string.until, dateOf(dateFromWeeks(g.end).toString())))
                }
            }
            items(g.rows, { it.milestone.id }) { x -> Bar(ws, x, from, to, isBeside(state.selected, x.milestone.id), Modifier.animateItem()) }
        }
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
    Column(modifier.fillMaxWidth().sharedSurface("item-${m.id}").clip(MaterialTheme.shapes.medium).background(if (open) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent).clickable { shell.tasker.select(m.id) }.padding(vertical = 10.dp), Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            StatusMark(if (x.isDone) Status.Done else ownStatus(m), size = 18.dp)
            Text(titleOf(m.title), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Small("${x.stats.done}/${x.stats.total}")
        }
        Canvas(Modifier.fillMaxWidth().height(18.dp)) {
            fun px(w: Double) = ((w - from) / (to - from) * size.width).toFloat()
            val step = when { to - from > 60 -> 8; to - from > 26 -> 4; to - from > 13 -> 2; else -> 1 }
            var w = ceil(from); while (w <= to) { drawLine(grid, Offset(px(w), 0f), Offset(px(w), size.height)); w += step }
            fun bar(a: Double, b: Double, c: Color, alpha: Float = 1f) { if (b > a) drawRoundRect(c, Offset(px(a), 0f), Size((px(b) - px(a)).coerceAtLeast(6f), size.height), CornerRadius(size.height / 2), alpha = alpha) }
            val start = x.start.coerceAtLeast(from)
            if (x.isDone) bar(start, x.end, color, .35f) else {
                if (x.start < 0) bar(start, minOf(0.0, x.end), color, .35f)
                bar(maxOf(x.start, 0.0), x.end, color)
                if (x.late) bar(maxOf(x.end, x.start, 0.0), x.forecastEnd, late, .6f)
            }
            drawLine(now, Offset(px(0.0), 0f), Offset(px(0.0), size.height), 4f)
        }
        val waits = x.deps.mapNotNull { ws.milestone(it)?.title }.joinToString()
        Small(when {
            x.isDone -> stringResource(R.string.status_done)
            x.late -> stringResource(R.string.forecast_late, dateOf(dateFromWeeks(x.forecastEnd).toString()))
            x.open == 0 && !x.fixed && !x.fixedEnd -> stringResource(R.string.no_open_tasks)
            x.early -> stringResource(R.string.starts_early, waits)
            waits.isNotEmpty() -> stringResource(R.string.waits_until, waits, dateOf(dateFromWeeks(x.end).toString()))
            else -> stringResource(R.string.from_to, dateOf(dateFromWeeks(x.start).toString()), dateOf(dateFromWeeks(x.end).toString()))
        }, color = if (x.late || x.early) late else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
