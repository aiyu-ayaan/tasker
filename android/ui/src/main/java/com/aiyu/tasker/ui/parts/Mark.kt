package com.aiyu.tasker.ui.parts

import androidx.compose.foundation.Canvas
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.geometry.Offset
import com.aiyu.tasker.ui.theme.taskColors

/** The mark is drawn in a square of this size. */
const val MARK_SIDE = 208f

/** A piece of the mark: its place and its corners, clockwise from the top left. */
class MarkPart(val box: Rect, val corners: List<Float>) {
    val path = Path().apply {
        val (a, b, c, d) = corners.map { CornerRadius(it) }
        addRoundRect(RoundRect(box, a, b, c, d))
    }
}

/** Crossbar, stem and the task tucked under the arm (`docs/brand`). */
val MarkParts = listOf(
    MarkPart(Rect(0f, 0f, 208f, 60f), listOf(40f, 40f, 8f, 8f)),
    MarkPart(Rect(72f, 52f, 136f, 208f), listOf(0f, 0f, 8f, 8f)),
    MarkPart(Rect(156f, 80f, 208f, 156f), listOf(8f, 8f, 44f, 8f)),
)

@Composable
fun markColors(): List<Color> = MaterialTheme.colorScheme.primary.let { listOf(it, it, MaterialTheme.taskColors.checklist) }

@Composable
fun TaskerMark(modifier: Modifier = Modifier) {
    val colors = markColors()
    Canvas(modifier) {
        scale(size.minDimension / MARK_SIDE, Offset.Zero) { MarkParts.forEachIndexed { i, p -> drawPath(p.path, colors[i]) } }
    }
}
