package com.aiyu.tasker.ui.parts

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.Panes
import com.aiyu.tasker.engine.logic.Widths
import com.aiyu.tasker.engine.logic.panes

@Composable
fun windowWidth(): Dp = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp() }

/** How the window is split; `panes` in the engine decides. */
@Composable
fun windowPanes(open: Boolean = false, folded: Boolean = false): Panes {
    val size = LocalWindowInfo.current.containerSize
    return with(LocalDensity.current) { panes(size.width.toDp().value.toInt(), size.height.toDp().value.toInt(), open, folded) }
}

/** A phone: everything as it is there. */
@Composable
fun isCompact(): Boolean = windowPanes().widths == Widths.Compact

/** From here a task opens beside the view instead of above it. */
@Composable
fun hasSidePane(): Boolean = windowPanes(open = true).beside > 0

/** It is the one that stands beside the list: its row stays marked. */
@Composable
fun isBeside(open: String?, id: String): Boolean = open == id && hasSidePane()

/** True while the navigation rail is there: no floating bar lies over the lists. */
val LocalRail = staticCompositionLocalOf { false }

/** The room a list leaves at its end for the floating bar and the button above it. */
@Composable
fun barRoom(room: Dp = 104.dp): Dp = if (LocalRail.current) 24.dp else room

/** Gives [content] the distance to the sides that keeps a column at most [max] wide, centred. The whole width still scrolls. */
@Composable
fun Centred(max: Dp, side: Dp = 12.dp, modifier: Modifier = Modifier, content: @Composable (Dp) -> Unit) {
    val compact = isCompact()
    BoxWithConstraints(modifier.fillMaxSize(), Alignment.TopCenter) { content(if (compact) side else maxOf(side, (maxWidth - max) / 2)) }
}
