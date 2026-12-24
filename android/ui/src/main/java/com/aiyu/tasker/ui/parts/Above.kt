package com.aiyu.tasker.ui.parts

import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.isCtrlPressed
import android.view.WindowManager
import com.aiyu.tasker.ui.LocalShell
import androidx.compose.ui.graphics.luminance
import androidx.core.view.WindowCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import com.aiyu.tasker.ui.Shell
import com.aiyu.tasker.ui.theme.clickHaptics
import kotlin.coroutines.cancellation.CancellationException

/** Remembers where the screen was last touched or clicked: a menu opens there. */
@Composable
fun Modifier.notesPointer(shell: Shell): Modifier {
    var here by remember { mutableStateOf<LayoutCoordinates?>(null) }
    return onGloballyPositioned { here = it }.pointerInput(shell) {
        awaitPointerEventScope {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                if (event.type != PointerEventType.Press) continue
                shell.point = here?.takeIf { it.isAttached }?.localToScreen(event.changes.first().position) ?: Offset.Unspecified
                shell.byKey = false
            }
        }
    }
}

/** A right click does what holding does. Before `combinedClickable` in the chain, which would take it for a click. */
fun Modifier.rightClick(action: () -> Unit): Modifier = pointerInput(action) {
    awaitEachGesture {
        var event = awaitPointerEvent(PointerEventPass.Initial)
        val asked = event.type == PointerEventType.Press && event.buttons.isSecondaryPressed && event.changes.first().type == PointerType.Mouse
        if (asked) action()
        // Taken until the button is up, so that nothing below starts a click.
        while (asked && event.changes.any { it.pressed }) { event.changes.forEach { it.consume() }; event = awaitPointerEvent(PointerEventPass.Initial) }
        event.changes.forEach { if (asked) it.consume() }
    }
}

/**
 * A window above everything, for what is not a sheet where there is room. A tap beside it closes it, the back gesture
 * shrinks it and then does [onBack].
 */
@Composable
fun Above(onClose: () -> Unit, dim: Boolean, onBack: () -> Unit = onClose, content: @Composable BoxScope.(Modifier) -> Unit) =
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val view = LocalView.current
        val window = (view.parent as? DialogWindowProvider)?.window
        // Without dimming, the icons of the system bars have to stay readable on what is below.
        val light = MaterialTheme.colorScheme.surface.luminance() > .5f
        SideEffect {
            if (dim || window == null) return@SideEffect
            // A dim of its own, if only of nothing, would take the place of the one of a dialog below.
            window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            WindowCompat.getInsetsController(window, view).run { isAppearanceLightStatusBars = light; isAppearanceLightNavigationBars = light }
        }
        var pull by remember { mutableFloatStateOf(0f) }
        val back by rememberUpdatedState(onBack)
        PredictiveBackHandler { events ->
            try { events.collect { pull = it.progress } } catch (cancel: CancellationException) { pull = 0f; throw cancel }
            pull = 0f
            back()
        }
        Box(Modifier.fillMaxSize().clickHaptics()) {
            Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { onClose() } })
            content(Modifier.graphicsLayer { val s = 1f - .1f * pull; scaleX = s; scaleY = s })
        }
    }

/** A form: a sheet on a phone, a dialog in the middle where there is room. What is typed has to be kept outside [content]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FormSheet(onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    if (isCompact()) {
        ModalBottomSheet(onClose, Modifier.clickHaptics(), rememberModalBottomSheetState(skipPartiallyExpanded = true)) { content() }
        return
    }
    val shell = LocalShell.current
    Above(onClose, dim = true) { shrink ->
        Box(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), Alignment.Center) {
            Surface(shrink.notesPointer(shell).widthIn(max = 560.dp).fillMaxWidth(), MaterialTheme.shapes.extraLarge, MaterialTheme.colorScheme.surfaceContainerLow) {
                Column(Modifier.padding(top = 24.dp), content = content)
            }
        }
    }
}

/** The mouse wheel, for the sheets that move by hand: [turn] in notches, [ctrl] while Ctrl is held. */
fun Modifier.wheel(turn: PointerInputScope.(at: Offset, by: Offset, ctrl: Boolean) -> Unit): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            // First, or the pager behind a picture takes the wheel for turning.
            val e = awaitPointerEvent(PointerEventPass.Initial)
            if (e.type != PointerEventType.Scroll) continue
            val change = e.changes.first()
            this@pointerInput.turn(change.position, change.scrollDelta, e.keyboardModifiers.isCtrlPressed)
            e.changes.forEach { it.consume() }
        }
    }
}
