package com.aiyu.tasker

import android.animation.ValueAnimator
import android.view.RoundedCorner
import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.shape.RoundedCornerShape
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The back gesture as the finger makes it: the page follows, what one returns to shows behind it. */
internal class BackSwipe<S>(val state: SeekableTransitionState<S>) {
    lateinit var scenes: Transition<S>
    /** A finger holds the page, or it is on its way after it let go. */
    var held by mutableStateOf(false)
    /** How far the finger is, and how far the page has gone after it was let go. */
    val pull = Animatable(0f)
    val gone = Animatable(0f)
    var fromRight by mutableStateOf(false)
    /** The part at the side goes, not the page in the middle. */
    var aside by mutableStateOf(false)
    var corner = 0f
    /** The way to the end after the finger let go: a quick second swipe waits for it, or the first one's step would be lost. */
    var settling: Job? = null

    /** The platform's look for a full screen: down to 90 %, rounded, 8 dp to the side of the swipe; behind it, dimmed, the place before. */
    fun look(scene: S): Modifier = when {
        !held || aside -> Modifier
        scene == state.currentState -> Modifier.graphicsLayer {
            val p = pull.value
            val scale = 1f - .1f * p
            scaleX = scale
            scaleY = scale
            translationX = (if (fromRight) -8 else 8).dp.toPx() * p
            alpha = 1f - gone.value
            shape = RoundedCornerShape(if (corner > 0f) corner else 28.dp.toPx())
            clip = p > 0f
        }
        else -> Modifier.drawWithContent { drawContent(); drawRect(Color.Black, alpha = .3f * (1f - gone.value)) }
    }

    /** The part at the side slides out with the finger. */
    val side: Modifier get() = if (!aside) Modifier else Modifier.graphicsLayer { translationX = size.width * (pull.value * .5f + gone.value * .5f) }
}

/** Without motion of its own while a finger holds the page: [BackSwipe.look] draws it. */
internal fun swipeSpec(held: Boolean): ContentTransform =
    if (held) (EnterTransition.None togetherWith fadeOut(tween(300), targetAlpha = .99f)).apply { targetContentZIndex = -1f }
    else fadeIn() togetherWith fadeOut()

/**
 * [scene] is what stands now, [before] what back would lead to (in the middle and at the side), [aside] what stands at the side.
 * With animations switched off nothing moves until the finger lets go.
 */
@Composable
internal fun <S : Any> rememberBackSwipe(scene: S, enabled: Boolean, before: () -> Pair<S, S?>, aside: () -> S?, back: () -> Unit): BackSwipe<S> {
    val swipe = remember { BackSwipe(SeekableTransitionState(scene)) }
    swipe.scenes = rememberTransition(swipe.state, label = "scene")
    val scope = rememberCoroutineScope()
    LaunchedEffect(scene) { swipe.state.animateTo(scene) }
    val view = LocalView.current
    val leadsTo by rememberUpdatedState(before)
    val besides by rememberUpdatedState(aside)
    val goBack by rememberUpdatedState(back)
    PredictiveBackHandler(enabled) { events ->
        swipe.settling?.takeIf { it.isActive }?.let { it.join(); withFrameNanos {} }
        val (target, targetSide) = leadsTo()
        val moves = target != swipe.state.currentState
        val slides = !moves && targetSide != besides() && besides() != null
        val shows = ValueAnimator.areAnimatorsEnabled() && (moves || slides)
        swipe.corner = view.rootWindowInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius?.toFloat() ?: 0f
        try {
            events.collect { e ->
                if (!shows) return@collect
                swipe.held = true
                swipe.aside = slides
                swipe.fromRight = e.swipeEdge == BackEventCompat.EDGE_RIGHT
                swipe.pull.snapTo(e.progress)
                if (moves) swipe.state.seekTo(e.progress.coerceIn(.01f, .99f), target)
            }
        } catch (cancel: CancellationException) {
            // Let go: it springs back.
            if (swipe.held) swipe.settling = scope.launch {
                swipe.pull.animateTo(0f)
                if (moves) swipe.state.snapTo(swipe.state.currentState)
                swipe.held = false
                swipe.aside = false
            }
            throw cancel
        }
        // Three buttons send no progress: then there is nothing to finish.
        if (!swipe.held) return@PredictiveBackHandler goBack()
        swipe.settling = scope.launch {
            swipe.gone.animateTo(1f, tween(150))
            goBack()
            if (moves) swipe.state.snapTo(target)
            // A part that closes shrinks away where it has slid to.
            else if (targetSide == null) delay(400)
            swipe.held = false
            swipe.aside = false
            swipe.gone.snapTo(0f)
            swipe.pull.snapTo(0f)
        }
    }
    return swipe
}
