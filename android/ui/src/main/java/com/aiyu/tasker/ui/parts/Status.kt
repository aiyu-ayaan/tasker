package com.aiyu.tasker.ui.parts

import androidx.annotation.StringRes
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.graphics.shapes.Morph
import androidx.graphics.shapes.toPath
import com.aiyu.tasker.engine.model.SetStatus
import com.aiyu.tasker.engine.model.Status
import com.aiyu.tasker.engine.model.shown
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.theme.taskColors

@get:StringRes
val Status.label: Int
    get() = when (this) {
        Status.Open -> R.string.status_open
        Status.Ready -> R.string.status_ready
        Status.Progress -> R.string.status_progress
        Status.Done -> R.string.status_done
        Status.Unclear -> R.string.status_unclear
        Status.Blocked -> R.string.status_blocked
    }

@get:StringRes
val SetStatus.label: Int get() = shown().label

@StringRes
fun prioLabel(prio: Int): Int = when (prio) {
    1 -> R.string.prio_high
    2 -> R.string.prio_medium
    3 -> R.string.prio_low
    else -> R.string.prio_none
}

@Composable
fun statusColor(status: Status): Color = when (status) {
    Status.Open -> MaterialTheme.colorScheme.outline
    Status.Ready -> MaterialTheme.colorScheme.onSurface
    Status.Progress -> MaterialTheme.colorScheme.primary
    Status.Done -> MaterialTheme.taskColors.ok
    Status.Unclear -> MaterialTheme.taskColors.unclear
    Status.Blocked -> MaterialTheme.taskColors.prio1
}

private val ToDone by lazy { Morph(MaterialShapes.Circle, MaterialShapes.Cookie9Sided) }

/**
 * The circle in front of a task. Finishing one turns it into a filled cookie while the tick draws itself:
 * the one small reward in the list. [faded]: the status comes from a subtask, not from the task.
 */
@Composable
fun StatusMark(status: Status, modifier: Modifier = Modifier, size: Dp = 20.dp, faded: Boolean = false) {
    val spring by animateFloatAsState(if (status == Status.Done) 1f else 0f, MaterialTheme.motionScheme.defaultSpatialSpec(), label = "done")
    val color by animateColorAsState(statusColor(status), MaterialTheme.motionScheme.defaultEffectsSpec(), label = "status")
    val soft = when (status) {
        Status.Unclear -> MaterialTheme.taskColors.unclearSoft
        Status.Blocked -> MaterialTheme.colorScheme.errorContainer
        else -> Color.Transparent
    }
    val tick = MaterialTheme.colorScheme.surface
    val path = remember { Path() }
    Canvas(modifier.size(size)) {
        val done = spring.coerceIn(0f, 1f)
        val u = this.size.minDimension / 20f
        val alpha = if (faded) 0.55f else 1f
        val stroke = Stroke(1.8f * u, cap = StrokeCap.Round)
        if (done > 0.01f) {
            path.rewind()
            path.addPath(ToDone.toPath(done).asComposePath())
            path.transform(Matrix().apply { scale(this@Canvas.size.width, this@Canvas.size.height) })
            drawPath(path, color, alpha * done)
            drawTick(done, tick, u)
        }
        if (done < 0.99f) {
            val r = 7.6f * u
            if (soft != Color.Transparent) drawCircle(soft, r, alpha = alpha)
            drawCircle(color, r, style = stroke, alpha = alpha * (1f - done))
            when (status) {
                Status.Ready -> drawCircle(color, 3f * u, alpha = alpha)
                Status.Progress -> drawArc(color, -90f, 180f, true, Offset(center.x - r, center.y - r), Size(2 * r, 2 * r), alpha)
                Status.Blocked -> drawLine(color, Offset(6.8f * u, 10f * u), Offset(13.2f * u, 10f * u), 1.8f * u, StrokeCap.Round, alpha = alpha)
                Status.Unclear -> {
                    path.rewind()
                    path.moveTo(7.9f * u, 7.9f * u)
                    path.cubicTo(7.9f * u, 5f * u, 12.4f * u, 5.1f * u, 12.2f * u, 7.9f * u)
                    path.cubicTo(12.1f * u, 9.4f * u, 10f * u, 9.4f * u, 10f * u, 11.3f * u)
                    drawPath(path, color, alpha, stroke)
                    drawCircle(color, 1.1f * u, Offset(10f * u, 14.1f * u), alpha)
                }
                else -> {}
            }
        }
    }
}

private fun DrawScope.drawTick(p: Float, color: Color, u: Float) {
    val whole = Path().apply { moveTo(6.2f * u, 10.3f * u); lineTo(8.9f * u, 13f * u); lineTo(13.9f * u, 7.4f * u) }
    val measure = PathMeasure().apply { setPath(whole, false) }
    val part = Path().also { measure.getSegment(0f, measure.length * p, it, true) }
    drawPath(part, color, style = Stroke(2f * u, cap = StrokeCap.Round))
}

/** Signal bars: high fills all three, none leaves them pale. */
@Composable
fun PrioMark(prio: Int, modifier: Modifier = Modifier, size: Dp = 16.dp) {
    val color = when (prio) {
        1 -> MaterialTheme.taskColors.prio1
        2 -> MaterialTheme.taskColors.prio2
        3 -> MaterialTheme.taskColors.prio3
        else -> MaterialTheme.colorScheme.outline
    }
    Canvas(modifier.size(size)) {
        val u = this.size.minDimension / 14f
        for (i in 0..2) {
            val h = (4 + i * 3) * u
            drawRoundRect(
                color, Offset((1 + i * 4.5f) * u, 13 * u - h), Size(3 * u, h), CornerRadius(u),
                alpha = if (prio != 0 && i < 4 - prio) 1f else 0.3f,
            )
        }
    }
}

/** One bar, one section per task and checklist item, in the colours of their status. [parts]: colour and count, in order. */
@Composable
fun SegBar(parts: List<Pair<Color, Int>>, modifier: Modifier = Modifier) {
    val n = parts.sumOf { it.second }
    if (n == 0) return
    Canvas(modifier) {
        val gap = 1.5.dp.toPx()
        val unit = size.width / n
        // Too many sections for this width run together per colour.
        val single = unit >= gap * 3
        val round = CornerRadius(size.height / 2)
        var x = 0f
        for ((color, count) in parts) repeat(if (single) count else minOf(count, 1)) {
            val w = if (single) unit else unit * count
            drawRoundRect(color, Offset(x, 0f), Size((w - gap).coerceAtLeast(gap), size.height), round)
            x += w
        }
    }
}
