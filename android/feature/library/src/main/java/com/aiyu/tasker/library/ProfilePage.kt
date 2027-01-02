package com.aiyu.tasker.library

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.Layer.SettingsPart.Part
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.tabular
import java.text.NumberFormat
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.math.ceil
import kotlin.math.sqrt

@Composable
private fun num(n: Int): String = NumberFormat.getIntegerInstance(LocalConfiguration.current.locales[0]).format(n)

/** Who one is and what has been done; the form lies behind "Edit profile". As `src/client/ui/Profile.tsx`. */
@Composable
internal fun ColumnScope.ProfilePage(state: TaskerState, a: Account) {
    val shell = LocalShell.current
    var p by kept<Profile?>(Part.Profile, "numbers", null)
    var failed by remember { mutableStateOf<String?>(null) }
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(tries) { failed = null; try { p = shell.tasker.api.profile(ZoneId.systemDefault().id) } catch (e: ApiException) { failed = e.message } }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
        Avatar(a.avatar.ifEmpty { a.name.take(1) }, size = 112.dp)
        Text(a.name.ifEmpty { a.email }, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
        if (!a.local) Small(a.email)
        p?.let { Small(stringResource(R.string.profile_since, dateOf(it.since))) }
        FilledTonalButton({ shell.open(Layer.SettingsPart(Part.EditProfile)) }, Modifier.padding(top = 8.dp)) {
            Icon(Icons.Rounded.Edit, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.profile_edit))
        }
    }
    val shown = p
    if (failed != null) Block(null) {
        Text(failed.orEmpty(), color = MaterialTheme.colorScheme.error)
        OutlinedButton({ tries++ }) { Text(stringResource(R.string.try_again)) }
    }
    if (shown != null) Numbers(state, shown) else if (failed == null) Loading()
}

@Composable
private fun Numbers(state: TaskerState, p: Profile) {
    val finished = stringResource(R.string.profile_finished)
    Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(12.dp)) {
        Tile(stringResource(R.string.profile_streak), pluralStringResource(R.plurals.profile_days, p.streak.now, p.streak.now), stringResource(R.string.profile_best, pluralStringResource(R.plurals.profile_days, p.streak.best, p.streak.best)))
        Tile(stringResource(R.string.profile_week), num(p.week), finished)
    }
    Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(12.dp)) {
        Tile(stringResource(R.string.profile_month), num(p.month), finished)
        Tile(stringResource(R.string.profile_all_time), num(p.finished), finished)
    }
    Block(stringResource(R.string.profile_activity)) { Activity(p) }
    if (p.mix.run { tasks + milestones + pages + canvases } > 0) Block(stringResource(R.string.profile_mix)) { Mix(p.mix) }
    Block(stringResource(R.string.profile_tasks)) {
        val primary = MaterialTheme.colorScheme.primary
        val ground = MaterialTheme.colorScheme.surfaceContainerLow
        val parts = listOf(
            Triple(R.string.status_done, p.tasks.done, primary),
            Triple(R.string.status_progress, p.tasks.progress, primary.copy(alpha = .62f).compositeOver(ground)),
            Triple(R.string.status_ready, p.tasks.ready, primary.copy(alpha = .34f).compositeOver(ground)),
            Triple(R.string.status_open, p.tasks.open, MaterialTheme.colorScheme.outlineVariant),
        )
        if (parts.any { it.second > 0 }) Row(Modifier.fillMaxWidth().height(10.dp), Arrangement.spacedBy(2.dp)) {
            for ((_, n, color) in parts) if (n > 0) Box(Modifier.weight(n.toFloat()).fillMaxHeight().clip(MaterialTheme.shapes.extraSmall).background(color))
        }
        for ((label, n, color) in parts) Fact(stringResource(label), n, color)
    }
    val busiest = p.busiest.mapNotNull { b -> state.boot?.projects?.find { it.id == b.id }?.let { it to b } }
    if (busiest.isNotEmpty()) Block(stringResource(R.string.profile_busiest)) {
        for ((project, b) in busiest) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            ProjectMark(project)
            Column { Text(project.name); Small(stringResource(R.string.profile_done_open, num(b.done), num(b.open))) }
        }
    }
    Block(stringResource(R.string.profile_workspace)) {
        Fact(stringResource(R.string.profile_own_projects), p.projects.own)
        Fact(stringResource(R.string.profile_shared_projects), p.projects.shared)
        Fact(stringResource(R.string.profile_active_milestones), p.milestones.active)
        Fact(stringResource(R.string.profile_done_milestones), p.milestones.done)
        Fact(stringResource(R.string.pages), p.pages)
        Fact(stringResource(R.string.profile_canvases), p.canvases)
    }
    Text(stringResource(R.string.profile_scope), Modifier.padding(horizontal = 4.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun RowScope.Tile(label: String, value: String, sub: String) = Surface(Modifier.weight(1f).fillMaxHeight(), MaterialTheme.shapes.large, MaterialTheme.colorScheme.surfaceContainerLow) {
    Column(Modifier.padding(16.dp).semantics(mergeDescendants = true) {}) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
        Text(value, style = MaterialTheme.typography.headlineSmall)
        Text(sub, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun Fact(label: String, n: Int, color: Color? = null) = Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
    if (color != null) Dot(color)
    Text(label, Modifier.weight(1f))
    Text(num(n), style = MaterialTheme.typography.titleSmall.tabular())
}

/** What the work was made of, one axis for each kind; the largest share reaches the end of its axis. */
@Composable
private fun Mix(m: Profile.Mix) {
    val all = (m.tasks + m.milestones + m.pages + m.canvases).toFloat()
    // From the top clockwise.
    val axes = listOf(R.string.milestones to m.milestones, R.string.pages to m.pages, R.string.profile_canvases to m.canvases, R.string.tasks to m.tasks)
    val max = axes.maxOf { it.second }.toFloat()
    val color = MaterialTheme.colorScheme.primary
    val ground = MaterialTheme.colorScheme.surfaceContainerLow
    val percent = NumberFormat.getPercentInstance(LocalConfiguration.current.locales[0])
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    @Composable fun Label(i: Int, modifier: Modifier = Modifier) = Column(modifier.semantics(mergeDescendants = true) {}, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(percent.format(axes[i].second / all), style = MaterialTheme.typography.titleSmall.tabular())
        Text(stringResource(axes[i].first), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
    }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Label(0)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Label(3, Modifier.weight(1f))
            Canvas(Modifier.size(150.dp)) {
                val dot = 4.dp.toPx()
                val reach = size.minDimension / 2 - dot
                val ways = listOf(Offset(0f, -1f), Offset(if (rtl) -1f else 1f, 0f), Offset(0f, 1f), Offset(if (rtl) 1f else -1f, 0f))
                val ends = ways.mapIndexed { i, way -> center + way * (reach * axes[i].second / max) }
                for (way in ways) drawLine(color, center, center + way * reach, 2.dp.toPx())
                drawPath(Path().apply { ends.forEachIndexed { i, e -> if (i == 0) moveTo(e.x, e.y) else lineTo(e.x, e.y) }; close() }, color, .45f)
                for (e in ends) { drawCircle(color, dot, e); drawCircle(ground, dot / 2, e) }
            }
            Label(1, Modifier.weight(1f))
        }
        Label(2)
    }
}

/** As many weeks as fit, at most a year; one column a week from Monday on. A tap says what a day holds. */
@Composable
private fun Activity(p: Profile) {
    val counts = remember(p) { p.days.associate { it.day to it.n } }
    val max = counts.values.maxOrNull() ?: 1
    val today = remember(p) { LocalDate.parse(p.today) }
    val monday = today.minusDays(today.dayOfWeek.value - 1L)
    var picked by remember(p) { mutableStateOf<LocalDate?>(null) }
    val sum = stringResource(R.string.profile_activity_said, num(counts.values.sum()), num(counts.size))
    val primary = MaterialTheme.colorScheme.primary
    val ground = MaterialTheme.colorScheme.surfaceContainerLow
    val levels = listOf(MaterialTheme.colorScheme.surfaceContainerHighest) + listOf(.35f, .55f, .77f, 1f).map { primary.copy(alpha = it).compositeOver(ground) }
    val ring = MaterialTheme.colorScheme.onSurface
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val weeks = (maxWidth / 15.dp).toInt().coerceIn(1, 53)
        val gap = with(LocalDensity.current) { 3.dp.toPx() }
        val step = (constraints.maxWidth + gap) / weeks
        val first = monday.minusWeeks(weeks - 1L)
        Canvas(
            Modifier.fillMaxWidth().height(with(LocalDensity.current) { (step * 7 - gap).toDp() }).semantics { contentDescription = sum }
                .pointerInput(first, step, rtl) {
                    detectTapGestures { at ->
                        val x = if (rtl) size.width - at.x else at.x
                        val day = first.plusDays((x / step).toInt().coerceIn(0, weeks - 1) * 7L + (at.y / step).toInt().coerceIn(0, 6))
                        picked = day.takeIf { it <= today && it != picked }
                    }
                },
        ) {
            val side = step - gap
            for (i in 0..ChronoUnit.DAYS.between(first, today).toInt()) {
                val day = first.plusDays(i.toLong())
                val x = (i / 7) * step
                val at = Offset(if (rtl) size.width - x - side else x, (i % 7) * step)
                // The root keeps one very busy day from making all others look alike.
                val level = ceil(4 * sqrt((counts[day.toString()] ?: 0) / max.toFloat())).toInt().coerceAtMost(4)
                if (day == picked) drawRoundRect(ring, at - Offset(gap / 2, gap / 2), Size(side + gap, side + gap), CornerRadius(side / 4))
                drawRoundRect(levels[level], at, Size(side, side), CornerRadius(side / 5))
            }
        }
    }
    val n = picked?.let { counts[it.toString()] ?: 0 }
    Text(if (n == null) sum else pluralStringResource(R.plurals.profile_on_day, n, n, dateOf(picked.toString())), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
}
