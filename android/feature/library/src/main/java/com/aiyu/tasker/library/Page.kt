package com.aiyu.tasker.library

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.ui.R

/** A screen of the settings: one column, or two where there is room and something for the second. No [onBack] beside the list. */
@Composable
internal fun SettingsPage(title: String, onBack: (() -> Unit)?, first: @Composable ColumnScope.() -> Unit, second: (@Composable ColumnScope.() -> Unit)? = null) {
    Scaffold(topBar = { TopAppBar({ Text(title) }, navigationIcon = { if (onBack != null) IconButton(onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) } }) }) { padding ->
        // By the width this screen has, which beside the list is not the window's.
        BoxWithConstraints {
            val two = second != null && maxWidth >= 840.dp
            Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                if (two) Row(Modifier.widthIn(max = 1100.dp), Arrangement.spacedBy(24.dp)) {
                    Column(Modifier.weight(1f), Arrangement.spacedBy(12.dp), content = first)
                    Column(Modifier.weight(1f), Arrangement.spacedBy(12.dp), content = second!!)
                } else Column(Modifier.widthIn(max = 640.dp), Arrangement.spacedBy(12.dp)) {
                    first()
                    second?.invoke(this)
                }
            }
        }
    }
}

@Composable
internal fun SectionTitle(text: String) = Text(text, Modifier.padding(start = 4.dp, top = 8.dp), MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall)
