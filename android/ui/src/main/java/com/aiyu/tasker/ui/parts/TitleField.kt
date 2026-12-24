package com.aiyu.tasker.ui.parts

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** A title that is written where it stands. It is saved when one leaves it; what others write shows until then. [startEmpty]: one that says nothing yet has the cursor at once. */
@Composable
fun TitleField(value: String, placeholder: String, enabled: Boolean, key: Any, modifier: Modifier = Modifier, style: TextStyle = MaterialTheme.typography.headlineMedium, single: Boolean = false, startEmpty: Boolean = false, onSave: (String) -> Unit) {
    var draft by remember(key) { mutableStateOf<String?>(null) }
    val save by rememberUpdatedState(onSave)
    val now by rememberUpdatedState(value)
    val focus = LocalFocusManager.current
    fun commit() { draft?.trim()?.let { if (it != now) save(it) }; draft = null }
    DisposableEffect(key) { onDispose { commit() } }
    val here = remember { FocusRequester() }
    LaunchedEffect(key) { if (startEmpty && enabled && value.isEmpty()) here.requestFocus() }
    BasicTextField(
        draft ?: value, { draft = it.replace("\n", " ") },
        modifier.fillMaxWidth().focusRequester(here).semantics { heading() }.onFocusChanged { if (!it.isFocused) commit() },
        enabled = enabled, singleLine = single, textStyle = style.copy(color = MaterialTheme.colorScheme.onSurface), cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Done), keyboardActions = KeyboardActions { focus.clearFocus() },
        decorationBox = { inner -> Box { if ((draft ?: value).isEmpty()) Text(placeholder, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = .7f), style = style); inner() } },
    )
}

@Composable
fun dateTime(iso: String): String = remember(iso) {
    runCatching { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).format(Instant.parse(iso).atZone(ZoneId.systemDefault())) }.getOrDefault(iso)
}

@Composable
fun dateOf(iso: String): String = remember(iso) {
    runCatching {
        val day = if (iso.length <= 10) java.time.LocalDate.parse(iso) else Instant.parse(iso).atZone(ZoneId.systemDefault()).toLocalDate()
        DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).format(day)
    }.getOrDefault(iso)
}
