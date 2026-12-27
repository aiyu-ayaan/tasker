package com.aiyu.tasker.editor

import com.aiyu.tasker.ui.parts.dialogBack
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.text.*
import com.aiyu.tasker.ui.parts.rememberCopy
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/** The word behind ``` of a code block. */
internal val Line.params: String get() = attrs["params"]?.jsonPrimitive?.contentOrNull.orEmpty()

private fun nameOf(fence: String) = CODE_LANGUAGES.firstOrNull { it.first == fence }?.second ?: fence

/** Above a code block: its language, chosen or guessed, and the button that copies it. */
@Composable
internal fun CodeHead(line: Line, state: EditorState) {
    val fence = line.params.substringBefore(' ')
    val guess = remember(fence, line.text) { if (fence.isEmpty()) guessLanguage(line.text) else "" }
    val label = when {
        fence == "text" -> stringResource(R.string.editor_code_plain)
        fence.isNotEmpty() -> nameOf(fence)
        guess.isNotEmpty() -> stringResource(R.string.editor_code_guessed, nameOf(guess))
        else -> stringResource(R.string.editor_code_plain)
    }
    var open by remember { mutableStateOf(false) }
    var typing by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1500); copied = false } }
    val copy = rememberCopy()
    fun choose(params: String) {
        open = false
        state.act { d, _ -> Edits.setAttrs(d, line.path, mapOf("params" to JsonPrimitive(params))) }
    }

    Row(Modifier.fillMaxWidth(), Arrangement.End, Alignment.CenterVertically) {
        Box {
            val spoken = stringResource(R.string.editor_code_language)
            if (!state.writable) Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            else TextButton({ open = true }) { Text(label, Modifier.semantics { onClick(spoken, null) }, style = MaterialTheme.typography.labelMedium) }
            DropdownMenu(open, { open = false }) {
                @Composable
                fun entry(params: String, name: String) = DropdownMenuItem(
                    { Text(name) }, { choose(params) },
                    trailingIcon = if (params == fence) ({ Icon(Icons.Rounded.Check, null) }) else null,
                )
                entry("", stringResource(R.string.editor_code_auto))
                entry("text", stringResource(R.string.editor_code_plain))
                DropdownMenuItem({ Text(stringResource(R.string.editor_code_other)) }, { open = false; typing = true })
                HorizontalDivider()
                for ((id, name) in CODE_LANGUAGES) entry(id, name)
            }
        }
        IconButton({ copy(line.text); copied = true }) {
            Icon(if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy, stringResource(if (copied) R.string.editor_code_copied else R.string.editor_code_copy), Modifier.size(18.dp))
        }
    }
    if (typing) {
        var name by remember { mutableStateOf(fence) }
        AlertDialog(
            onDismissRequest = { typing = false },
            modifier = Modifier.dialogBack { typing = false },
            title = { Text(stringResource(R.string.editor_code_other)) },
            text = { OutlinedTextField(name, { name = it }, singleLine = true) },
            confirmButton = { TextButton({ typing = false; choose(fenceName(name)) }, enabled = fenceName(name).isNotEmpty()) { Text(stringResource(com.aiyu.tasker.ui.R.string.save)) } },
            dismissButton = { TextButton({ typing = false }) { Text(stringResource(R.string.editor_cancel)) } },
        )
    }
}
