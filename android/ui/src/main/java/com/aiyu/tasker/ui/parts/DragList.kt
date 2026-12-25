package com.aiyu.tasker.ui.parts

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.NoteDrop
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.Shell

/** The list a row sits in, if its rows can be dragged. */
val LocalDragList = staticCompositionLocalOf<DragList?> { null }

/** Where the finger is, and what happens if it lets go there. */
class DragOver(val key: String, val where: NoteDrop, val commit: () -> Unit)

/**
 * Dragging rows of a LazyColumn: holding a row lifts it, moving drags it, letting go without moving opens its menu.
 * The gesture sits on the list, not on the row, so that it outlives a row that scrolls out of sight.
 */
class DragList(val list: LazyListState, private val haptic: HapticFeedback) {
    var lifted by mutableStateOf<String?>(null)
        private set
    var over by mutableStateOf<DragOver?>(null)
        private set

    var canLift: (String) -> Boolean = { false }
    /** `y`: height of the finger within the row under it, 0 to 1. */
    var drop: (dragged: String, over: String, y: Float) -> DragOver? = { _, _, _ -> null }
    var menu: (String) -> Unit = {}

    /** The finger has moved since the row was lifted. */
    internal var moving by mutableStateOf(false)
        private set
    private var down: String? = null
    private var ownHold = false
    private var finger by mutableFloatStateOf(0f)

    /** A finger is on this row and may lift it: its own long press must not open the menu. */
    fun holds(key: String): Boolean = down == key && !ownHold

    /** For what inside a row has a long press or a tap of its own. */
    val exempt: Modifier = Modifier.pointerInput(this) {
        awaitEachGesture { awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial); ownHold = true }
    }

    private fun at(y: Float) = list.layoutInfo.let { info ->
        val inContent = y + info.viewportStartOffset
        info.visibleItemsInfo.firstOrNull { inContent >= it.offset && inContent < it.offset + it.size }
            ?.let { item -> (item.key as? String)?.let { it to (inContent - item.offset) / item.size } }
    }

    private fun hover() {
        val from = lifted ?: return
        val next = at(finger)?.let { (key, y) -> drop(from, key, y) }
        if (next != null && (next.key != over?.key || next.where != over?.where)) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        over = next
    }

    val modifier: Modifier = Modifier.pointerInput(this) {
        awaitEachGesture {
            val first = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            ownHold = false
            if (first.type == PointerType.Mouse && !currentEvent.buttons.isPrimaryPressed) return@awaitEachGesture
            val key = at(first.position.y)?.first?.takeIf(canLift) ?: return@awaitEachGesture
            down = key
            try {
                // `null`: still there and still after the time of a long press.
                val gaveUp = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                    while (true) {
                        val c = awaitPointerEvent(PointerEventPass.Final).changes.firstOrNull { it.id == first.id } ?: break
                        if (c.changedToDownIgnoreConsumed()) continue
                        if (!c.pressed || c.isConsumed || (c.position - first.position).getDistance() > viewConfiguration.touchSlop) break
                    }
                }
                if (gaveUp != null || ownHold) return@awaitEachGesture
                lifted = key
                finger = first.position.y
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val c = event.changes.firstOrNull { it.id == first.id } ?: break
                    // Already taken when it arrives: the system cancelled the gesture.
                    val cancelled = c.isConsumed
                    event.changes.forEach { it.consume() }
                    if (cancelled) break
                    finger = c.position.y
                    if ((c.position - first.position).getDistance() > viewConfiguration.touchSlop) moving = true
                    if (lifted == null) break
                    if (!c.pressed) {
                        if (!moving) menu(key) else { hover(); over?.commit?.invoke() }
                        break
                    }
                    if (moving) hover()
                }
            } finally {
                down = null
                cancel()
            }
        }
    }

    /** Puts the row back where it was. */
    internal fun cancel() { lifted = null; over = null; moving = false }

    /** Near the upper and lower edge the list moves on by itself. */
    internal suspend fun scroll(edge: Float, step: Float) {
        while (true) {
            withFrameNanos {}
            val info = list.layoutInfo
            // What the bars cover does not count.
            val top = info.beforeContentPadding.toFloat()
            val bottom = (info.viewportEndOffset - info.viewportStartOffset - info.afterContentPadding).toFloat()
            val into = when {
                finger < top + edge -> -((top + edge - finger) / edge).coerceAtMost(1f)
                finger > bottom - edge -> ((finger - (bottom - edge)) / edge).coerceAtMost(1f)
                else -> 0f
            }
            if (into != 0f && list.scrollBy(into * step) != 0f) hover()
        }
    }
}

@Composable
fun rememberDragList(list: LazyListState): DragList {
    val haptic = LocalHapticFeedback.current
    val drag = remember(list, haptic) { DragList(list, haptic) }
    val density = androidx.compose.ui.platform.LocalDensity.current
    // Going back while dragging only ends the dragging.
    BackHandler(drag.lifted != null) { drag.cancel() }
    LaunchedEffect(drag, drag.moving) {
        if (drag.moving) with(density) { drag.scroll(64.dp.toPx(), 12.dp.toPx()) }
    }
    return drag
}

/** Dims the lifted row, and shows on the row under the finger a line before or after it, or a frame for "into". */
@Composable
fun Modifier.dropMark(drag: DragList, key: String, indent: Dp = 0.dp): Modifier {
    val color = MaterialTheme.colorScheme.primary
    return graphicsLayer { alpha = if (drag.lifted == key) 0.4f else 1f }.drawWithContent {
        drawContent()
        val where = drag.over?.takeIf { it.key == key }?.where ?: return@drawWithContent
        val line = 3.dp.toPx()
        if (where == NoteDrop.Into) {
            val corner = CornerRadius(12.dp.toPx())
            drawRoundRect(color.copy(alpha = 0.12f), cornerRadius = corner)
            drawRoundRect(color, cornerRadius = corner, style = Stroke(line))
        } else {
            val y = if (where == NoteDrop.Before) line / 2 else size.height - line / 2
            drawLine(color, Offset(indent.toPx(), y), Offset(size.width, y), line)
        }
    }
}

/** "Move up" and "Move down" for those who cannot drag, in the actions of TalkBack. */
@Composable
fun Modifier.moveActions(shell: Shell, id: String, enabled: Boolean): Modifier {
    val up = stringResource(R.string.move_up)
    val down = stringResource(R.string.move_down)
    if (!enabled) return this
    return semantics {
        customActions = listOf(up to -1, down to 1).filter { shell.tasker.canMoveBy(id, it.second) }
            .map { (label, by) -> CustomAccessibilityAction(label) { shell.tasker.moveBy(id, by); true } }
    }
}
