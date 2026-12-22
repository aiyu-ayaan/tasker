package com.aiyu.tasker.ui.parts

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.graphics.shapes.RoundedPolygon

/** An icon in one of the Material shapes. Decorative: what it says stands beside it. */
@Composable
fun ShapeIcon(icon: ImageVector, shape: RoundedPolygon, container: Color, content: Color, modifier: Modifier = Modifier, size: Dp = 48.dp) =
    Box(modifier.size(size).clip(shape.toShape()).background(container), Alignment.Center) { Icon(icon, null, Modifier.size(size / 2), content) }
