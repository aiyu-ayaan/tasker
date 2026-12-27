package com.aiyu.tasker

import kotlinx.coroutines.coroutineScope
import com.aiyu.tasker.ui.parts.BackEasing
import com.aiyu.tasker.ui.parts.PullEasing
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
import kotlinx.coroutines.launch

private const val OUT = 250
/** The part at the side leaves ever faster, so that it is out of sight just when the list takes its width. */
internal val SideOut = tween<Float>(200, easing = FastOutLinearInEasing)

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
    /** Where the page one returns to lies. A page keeps its place for good, so each gesture has to go below the last one. */
    var floor = 0f
    /** The way to the end after the finger let go: a quick second swipe waits for it, or the first one's step would be lost. */
    var settling: Job? = null

    /**
     * The platform's look for a full screen: under the finger down to 90 %, rounded, 8 dp to the side of the swipe; after
     * letting go it leaves in that direction and fades, while the place before comes forward and loses its dim.
     */
    fun look(scene: S): Modifier = when {
        !held || aside -> Modifier
        scene == state.currentState -> Modifier.graphicsLayer {
            val p = pull.value
            val scale = 1f - .1f * p
            scaleX = scale
            scaleY = scale
            translationX = (if (fromRight) -1 else 1) * (8.dp.toPx() * p + 96.dp.toPx() * gone.value)
            alpha = 1f - gone.value
            shape = RoundedCornerShape(if (corner > 0f) corner else 28.dp.toPx())
            clip = p > 0f
        }
        else -> Modifier
            .graphicsLayer { val s = .95f + .05f * gone.value; scaleX = s; scaleY = s }
            .drawWithContent { drawContent(); drawRect(Color.Black, alpha = .3f * (1f - gone.value)) }
    }

    /** The part at the side slides out with the finger. */
    val side: Modifier get() = if (!aside) Modifier else Modifier.graphicsLayer { translationX = size.width * (pull.value * .5f + gone.value * .5f) }
}

/** Without motion of its own while a finger holds the page: [BackSwipe.look] draws it. */
internal fun swipeSpec(swipe: BackSwipe<*>): ContentTransform =
    // It only has to last, not to be seen: less than this, and what lies below shows through.
    if (swipe.held) (EnterTransition.None togetherWith fadeOut(tween(300), targetAlpha = .9999f)).apply { targetContentZIndex = swipe.floor }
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
        // Also where the scene stays, as from one view to the first: the page answers the finger and fades through.
        val shows = ValueAnimator.areAnimatorsEnabled()
        swipe.corner = view.rootWindowInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius?.toFloat() ?: 0f
        swipe.floor--
        try {
            events.collect { e ->
                if (!shows) return@collect
                swipe.held = true
                swipe.aside = slides
                swipe.fromRight = e.swipeEdge == BackEventCompat.EDGE_RIGHT
                swipe.pull.snapTo(PullEasing.transform(e.progress))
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
        if (!shows) return@PredictiveBackHandler goBack()
        // A quick flick or a button may send no progress at all: it gets the same way out, not a cut.
        if (!swipe.held) {
            swipe.held = true
            swipe.aside = slides
            if (moves) swipe.state.seekTo(.01f, target)
        }
        swipe.settling = scope.launch {
            coroutineScope {
                val spec = if (slides) SideOut else tween(if (moves) OUT else OUT / 2, easing = BackEasing)
                if (moves || slides) launch { swipe.pull.animateTo(1f, spec) }
                swipe.gone.animateTo(1f, spec)
            }
            goBack()
            if (moves) swipe.state.snapTo(target)
            // Until it is gone: back in its place it would flash.
            else if (slides && targetSide == null) repeat(3) { withFrameNanos {} }
            if (!moves && !slides) {
                swipe.pull.snapTo(0f)
                swipe.gone.animateTo(0f, tween(OUT))
            }
            swipe.held = false
            swipe.aside = false
            swipe.gone.snapTo(0f)
            swipe.pull.snapTo(0f)
        }
    }
    return swipe
}
