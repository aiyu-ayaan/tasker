package com.aiyu.tasker.ui.parts

import androidx.compose.foundation.Canvas
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath

/** The three stepped bars of the mark, in a square of 18: a project, its tasks one step in. */
val MarkBars = listOf(Rect(0f, 0f, 18f, 5f), Rect(6f, 7f, 18f, 11f), Rect(6f, 13f, 14f, 17f))

@Composable
fun TaskerMark(modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.primary) = Canvas(modifier) {
    val u = size.minDimension / 18f
    val square = Path().apply { addRoundRect(RoundRect(Rect(Offset.Zero, Size(18 * u, 18 * u)), CornerRadius(5 * u))) }
    clipPath(square) {
        for (b in MarkBars) drawRect(color, Offset(b.left * u, b.top * u), Size(b.width * u, b.height * u))
    }
}
