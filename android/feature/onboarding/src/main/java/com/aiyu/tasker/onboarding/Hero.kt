package com.aiyu.tasker.onboarding

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.util.lerp
import androidx.graphics.shapes.Morph
import androidx.graphics.shapes.RoundedPolygon
import androidx.graphics.shapes.toPath
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.MarkBars
import com.aiyu.tasker.ui.theme.rememberReducedMotion
import com.aiyu.tasker.ui.theme.taskColors

/** One shape: where it floats (centre and width, in parts of the canvas) and which bar it becomes; the rest leave. */
private class Piece(from: RoundedPolygon, val at: Offset, val size: Float, val turn: Float, val bar: Rect?) {
    val morph = Morph(from, if (bar != null) MaterialShapes.Square else MaterialShapes.Circle)
}

private val pieces by lazy {
    listOf(
        Piece(MaterialShapes.Cookie9Sided, Offset(.30f, .32f), .42f, 90f, MarkBars[0]),
        Piece(MaterialShapes.Clover4Leaf, Offset(.72f, .40f), .34f, -90f, MarkBars[1]),
        Piece(MaterialShapes.Sunny, Offset(.44f, .74f), .32f, 180f, MarkBars[2]),
        Piece(MaterialShapes.Pill, Offset(.78f, .78f), .20f, -120f, null),
        Piece(MaterialShapes.SoftBurst, Offset(.10f, .66f), .16f, 200f, null),
        Piece(MaterialShapes.Gem, Offset(.62f, .08f), .14f, -160f, null),
    )
}

private fun part(t: Float, from: Float, to: Float) = ((t - from) / (to - from)).coerceIn(0f, 1f)
private fun pop(x: Float): Float = 1f + 2.7f * (x - 1) * (x - 1) * (x - 1) + 1.7f * (x - 1) * (x - 1)
private fun settle(x: Float): Float = if (x < .5f) 8 * x * x * x * x else 1 - 8 * (1 - x) * (1 - x) * (1 - x) * (1 - x)

/**
 * The one big moment of the app: loose shapes pop up, drift, and fall into line as the three bars of the mark.
 * It plays once and rests; a tap plays it again.
 */
@Composable
internal fun Hero(modifier: Modifier = Modifier) {
    val still = rememberReducedMotion()
    var plays by rememberSaveable { mutableIntStateOf(0) }
    var played by rememberSaveable { mutableIntStateOf(-1) }
    val time = remember { Animatable(if (played == plays || still) 1f else 0f) }
    LaunchedEffect(plays) {
        if (played == plays || still) return@LaunchedEffect
        time.snapTo(0f)
        time.animateTo(1f, tween(3200, easing = LinearEasing))
        played = plays
    }
    val c = MaterialTheme.colorScheme
    val colors = listOf(c.primary, c.tertiary, MaterialTheme.taskColors.unclear, c.primaryContainer, MaterialTheme.taskColors.info, c.tertiaryContainer)
    val label = stringResource(R.string.landing_hero)
    val path = remember { Path() }
    Canvas(modifier.semantics { contentDescription = label }.clickable(remember { MutableInteractionSource() }, null) { plays++ }) {
        val t = time.value
        val side = size.minDimension
        val unit = side * .62f / 18f
        val corner = Offset((size.width - 18 * unit) / 2, (size.height - 17 * unit) / 2)
        pieces.forEachIndexed { i, p ->
            val born = pop(part(t, i * .035f, .2f + i * .035f))
            val go = settle(part(t, .5f + i * .04f, .86f + i * .04f))
            val drift = part(t, 0f, .62f)
            val from = Offset(p.at.x * size.width, (p.at.y - .05f * drift) * size.height)
            val w0 = p.size * side * born
            val to = p.bar?.let { Offset(corner.x + it.center.x * unit, corner.y + it.center.y * unit) } ?: from
            val centre = Offset(lerp(from.x, to.x, go), lerp(from.y, to.y, go))
            val w = if (p.bar != null) lerp(w0, p.bar.width * unit, go) else w0 * (1 - go)
            val h = if (p.bar != null) lerp(w0, p.bar.height * unit, go) else w0 * (1 - go)
            if (w <= 0f || h <= 0f) return@forEachIndexed
            path.rewind()
            path.addPath(p.morph.toPath(go).asComposePath())
            path.transform(Matrix().apply {
                translate(centre.x, centre.y)
                rotateZ(p.turn * drift * (1 - go))
                scale(w, h)
                translate(-.5f, -.5f)
            })
            drawPath(path, if (p.bar != null) lerp(colors[i], c.primary, go) else colors[i])
        }
    }
}
