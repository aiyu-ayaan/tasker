package com.aiyu.tasker

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.EaseInOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.ui.parts.MARK_SIDE
import com.aiyu.tasker.ui.parts.MarkParts
import com.aiyu.tasker.ui.parts.markColors
import com.aiyu.tasker.ui.theme.rememberReducedMotion

private val draw = CubicBezierEasing(.2f, 0f, 0f, 1f)
private val pop = CubicBezierEasing(.34f, 1.56f, .64f, 1f)

/** When the mark is built, in ms: the times of `ic_splash.xml`. */
private const val BUILT = 680L
private const val REST = 220L
private const val HOP = 1200L

private fun part(t: Long, from: Long, length: Long) = ((t - from).toFloat() / length).coerceIn(0f, 1f)

/**
 * The splash screen of the system, continued: the mark is built, then its task hops until loading is over.
 * `since` is when the system began (uptime), `null` if it did not animate; then the mark is built here.
 */
@Composable
internal fun Splash(since: Long?, onBuilt: () -> Unit) {
    val still = rememberReducedMotion()
    var first by remember { mutableLongStateOf(0L) }
    var now by remember { mutableLongStateOf(0L) }
    val built by rememberUpdatedState(onBuilt)
    fun time() = if (still) BUILT else now - (since ?: first)
    LaunchedEffect(since) {
        if (still) return@LaunchedEffect built()
        var told = false
        while (true) {
            withFrameMillis { if (first == 0L) first = it; now = it }
            if (!told && time() >= BUILT) { told = true; built() }
        }
    }
    val colors = markColors()
    Canvas(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        val t = time()
        // As large as the icon of the system: 208 of 256 units at a quarter, in 108 for 288 dp.
        val unit = (288.dp.toPx() / 108 / 4)
        val corner = center - Offset(MARK_SIDE, MARK_SIDE) * (unit / 2)
        val hop = part((t - BUILT - REST).coerceAtLeast(0) % HOP, 0, HOP).let { EaseInOut.transform(if (it < .3f) it / .3f else ((.6f - it) / .3f).coerceAtLeast(0f)) }
        val task = pop.transform(part(t, 380, 300)) * (1 - .2f * hop)
        val sizes = listOf(Offset(draw.transform(part(t, 0, 280)), 1f), Offset(1f, draw.transform(part(t, 180, 280))), Offset(task, task))
        MarkParts.forEachIndexed { i, p ->
            withTransform({
                translate(corner.x, corner.y)
                scale(unit, unit, Offset.Zero)
                if (i == 2) translate(p.box.width * .28f * hop, p.box.height * .28f * hop)
                scale(sizes[i].x, sizes[i].y, p.box.topLeft)
            }) { drawPath(p.path, colors[i]) }
        }
    }
}
