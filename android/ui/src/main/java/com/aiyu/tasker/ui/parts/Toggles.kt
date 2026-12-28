package com.aiyu.tasker.ui.parts

import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.IconToggleButtonColors
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** An icon that is on or off, without a ground while it is off. All named: left out, the icon that is on takes the colour of the text around it. */
@Composable
fun toggleColors(): IconToggleButtonColors = MaterialTheme.colorScheme.let {
    IconButtonDefaults.filledIconToggleButtonColors(containerColor = Color.Transparent, contentColor = it.onSurfaceVariant, checkedContainerColor = it.primary, checkedContentColor = it.onPrimary)
}
