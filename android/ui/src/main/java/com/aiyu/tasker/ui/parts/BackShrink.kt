package com.aiyu.tasker.ui.parts

import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** Material's "emphasized decelerate": what follows a finger that has let go. */
val BackEasing = CubicBezierEasing(.05f, .7f, .1f, 1f)

/** How far a page goes with the finger: most of the way early on, as Android's own back preview does. */
val PullEasing = CubicBezierEasing(0f, 0f, 0f, 1f)

/** [backShrink] for a dialog of Material. Its handler has to be made inside the dialog's window, or the dialog takes the gesture first. */
fun Modifier.dialogBack(onBack: () -> Unit): Modifier = composed { backShrink(onBack = onBack) }

/**
 * The predictive back look for what closes in place: it shrinks under the finger, and after letting go it goes on fading
 * before [onBack] runs. What is still there afterwards fades in again.
 */
@Composable
fun Modifier.backShrink(enabled: Boolean = true, onBack: () -> Unit): Modifier {
    val pull = remember { Animatable(0f) }
    val gone = remember { Animatable(0f) }
    var fromRight by remember { mutableStateOf(false) }
    val back by rememberUpdatedState(onBack)
    PredictiveBackHandler(enabled) { events ->
        gone.snapTo(0f)
        try {
            events.collect { fromRight = it.swipeEdge == BackEventCompat.EDGE_RIGHT; pull.snapTo(PullEasing.transform(it.progress)) }
        } catch (cancel: CancellationException) {
            // This handler is cancelled already, so the way back needs a coroutine that is not.
            kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { pull.animateTo(0f) }
            throw cancel
        }
        coroutineScope {
            launch { pull.animateTo(1f, tween(200, easing = BackEasing)) }
            gone.animateTo(1f, tween(200, easing = BackEasing))
        }
        back()
        pull.snapTo(0f)
        gone.animateTo(0f, tween(200))
    }
    return graphicsLayer {
        val p = pull.value
        val scale = 1f - .1f * p
        scaleX = scale
        scaleY = scale
        translationX = (if (fromRight) -8 else 8).dp.toPx() * p
        alpha = 1f - gone.value
        shape = RoundedCornerShape(28.dp.toPx())
        clip = p > 0f
    }
}
