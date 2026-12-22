package com.aiyu.tasker.plan

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.Milestone
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.taskColors
import kotlin.math.roundToInt

/** How much was asked for and how much is done, by day, with the forecast. Touching it reads a day. */
@Composable
internal fun Burnup(state: TaskerState, ws: Workspace, m: Milestone) {
    val d = remember(ws, m, state.boot?.milestoneLog, state.settings.velocity) {
        burnupData(m, withNow(state.boot?.milestoneLog?.get(m.id) ?: backfillLog(ws, m), ws, m), state.settings.velocity)
    } ?: return
    SectionTitle(stringResource(R.string.burnup), count = "${d.dn}/${d.s}")
    var at by remember { mutableStateOf<Int?>(null) }
    val done = MaterialTheme.taskColors.ok
    val scope = MaterialTheme.colorScheme.onSurfaceVariant
    val grid = MaterialTheme.colorScheme.outlineVariant
    val dead = MaterialTheme.colorScheme.error
    val today = MaterialTheme.colorScheme.primary
    val label = stringResource(R.string.burnup_says, d.dn, d.s)
    Column {
        Canvas(
            Modifier.fillMaxWidth().height(170.dp).semantics { contentDescription = label }.pointerInput(d) {
                awaitEachGesture {
                    var x = awaitFirstDown().position.x
                    do {
                        at = (x / size.width * d.maxI).roundToInt().coerceIn(0, d.scope.lastIndex)
                        val c = awaitPointerEvent().changes.first(); x = c.position.x
                    } while (c.pressed)
                    at = null
                }
            },
        ) {
            val top = d.maxV.coerceAtLeast(1).toFloat()
            fun p(i: Double, v: Double) = Offset((i / d.maxI * size.width).toFloat(), (size.height - 6 - (v / top * (size.height - 16)).toFloat()))
            for (k in 0..2) p(0.0, top * k / 2.0).let { drawLine(grid, it, Offset(size.width, it.y)) }
            fun path(values: List<Int>) = Path().apply {
                val pts = values.mapIndexed { i, v -> p(i.toDouble(), v.toDouble()) }
                moveTo(pts[0].x, pts[0].y)
                if (pts.size == 1) lineTo(pts[0].x + 1, pts[0].y)
                else for (c in monotonePath(pts.map { it.x.toDouble() to it.y.toDouble() })) cubicTo(c.x1.toFloat(), c.y1.toFloat(), c.x2.toFloat(), c.y2.toFloat(), c.x.toFloat(), c.y.toFloat())
            }
            val line = path(d.doneS)
            val area = Path().apply { addPath(line); lineTo(p(d.doneS.lastIndex.toDouble(), 0.0).x, size.height - 6); lineTo(0f, size.height - 6); close() }
            drawPath(area, done.copy(alpha = .18f))
            val dash = PathEffect.dashPathEffect(floatArrayOf(10f, 10f))
            if (!d.done) p(d.todayI.toDouble(), 0.0).let { drawLine(today, Offset(it.x, 0f), it, 2f) }
            d.deadI?.let { i -> p(i.toDouble(), 0.0).let { drawLine(dead, Offset(it.x, 0f), it, 3f) } }
            d.fcI?.let { drawLine(done, p(d.todayI.toDouble(), d.dn.toDouble()), p(it, d.s.toDouble()), 4f, pathEffect = dash); drawLine(scope, p(d.todayI.toDouble(), d.s.toDouble()), p(it, d.s.toDouble()), 3f, pathEffect = dash) }
            drawPath(path(d.scope), scope, style = Stroke(4f, join = StrokeJoin.Round))
            drawPath(line, done, style = Stroke(6f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            at?.let { i -> drawCircle(scope, 9f, p(i.toDouble(), d.scope[i].toDouble())); drawCircle(done, 11f, p(i.toDouble(), d.doneS[i].toDouble())) }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            val i = at
            if (i != null) Small(stringResource(R.string.burnup_day, dateOf(d.start.plusDays(i.toLong()).toString()), d.doneS[i], d.scope[i]))
            else { Small(dateOf(d.start.toString())); Small(dateOf(d.start.plusDays(d.maxI.roundToInt().toLong()).toString())) }
        }
    }
}
