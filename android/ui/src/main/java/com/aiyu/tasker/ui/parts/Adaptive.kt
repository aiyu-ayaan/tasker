package com.aiyu.tasker.ui.parts

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
fun windowWidth(): Dp = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp() }

/** From here a task opens beside the view instead of above it. */
@Composable
fun hasSidePane(): Boolean = windowWidth() >= 600.dp

/** From here the drawer stays open. */
@Composable
fun hasFixedDrawer(): Boolean = windowWidth() >= 840.dp
