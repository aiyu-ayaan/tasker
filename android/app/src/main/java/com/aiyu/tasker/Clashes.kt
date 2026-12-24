package com.aiyu.tasker

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.CallSplit
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import kotlinx.serialization.json.*

/** Asks which version stays, one question after the other. Closing it only puts the question off. */
@Composable
internal fun ClashSheet(state: TaskerState) {
    val t = LocalShell.current.tasker
    val c = state.clashes.firstOrNull() ?: return
    if (state.clashesLater || state.signedOut) return
    // Outside the sheet, so that it survives turning the device.
    var anew by rememberSaveable(c.key) { mutableStateOf<String?>(null) }
    key(c.key) {
        FormSheet({ t.clashesLater(true) }) {
            Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp), Arrangement.spacedBy(12.dp)) {
                Text(stringResource(if (c.gone) R.string.clash_gone_title else R.string.clash_title, titleOf(c.title)), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                Text(stringResource(if (c.gone) R.string.clash_gone_text else if (c.before != null) R.string.clash_stored else R.string.clash_text))
                Versions(state, c)
                val hint = if (!c.gone) R.string.clash_undo else if (c.trashId == null) R.string.clash_gone_forever else null
                hint?.let { Text(stringResource(it), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
                anew?.let { text ->
                    OutlinedTextField(text, { anew = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.clash_new)) }, shape = MaterialTheme.shapes.medium, singleLine = !c.both, maxLines = if (c.both) 10 else 1)
                }
                FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End)) {
                    TextButton({ t.clashesLater(true) }) { Text(stringResource(R.string.clash_later)) }
                    val written = anew
                    when {
                        written != null -> {
                            TextButton({ anew = null }) { Text(stringResource(R.string.back)) }
                            Button({ t.answer(c, Answer.New(written)) }) { Text(stringResource(R.string.save)) }
                        }
                        c.gone -> {
                            OutlinedButton({ t.answer(c, Answer.Theirs) }) { Text(stringResource(R.string.clash_leave)) }
                            if (c.trashId != null) Button({ t.answer(c, Answer.Mine) }) { Text(stringResource(R.string.clash_restore)) }
                        }
                        else -> {
                            c.text?.let { field -> TextButton({ anew = c.mineOf(field) }) { Text(stringResource(R.string.clash_new)) } }
                            if (c.both) TextButton({ t.answer(c, Answer.Both) }) { Text(stringResource(R.string.clash_keep_both)) }
                            OutlinedButton({ t.answer(c, Answer.Theirs) }) { Text(stringResource(R.string.clash_keep_theirs)) }
                            Button({ t.answer(c, Answer.Mine) }) { Text(stringResource(R.string.clash_keep_mine)) }
                        }
                    }
                }
            }
        }
    }
}

/** Side by side where the words have room, large letters need more of it. */
@Composable
private fun Versions(state: TaskerState, c: Clash) {
    val mine = said(state.ws, c.mine)
    val theirs = said(state.ws, c.theirs)
    BoxWithConstraints {
        if (c.gone) Version(R.string.clash_mine, R.string.clash_copy_mine, mine, Modifier.fillMaxWidth())
        else if (maxWidth / LocalDensity.current.fontScale >= 440.dp) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Version(R.string.clash_mine, R.string.clash_copy_mine, mine, Modifier.weight(1f))
            Version(R.string.clash_theirs, R.string.clash_copy_theirs, theirs, Modifier.weight(1f))
        } else Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Version(R.string.clash_mine, R.string.clash_copy_mine, mine, Modifier.fillMaxWidth())
            Version(R.string.clash_theirs, R.string.clash_copy_theirs, theirs, Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun Version(name: Int, copyName: Int, text: String, modifier: Modifier) {
    val copy = rememberCopy()
    Surface(modifier, MaterialTheme.shapes.medium, MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column(Modifier.padding(start = 16.dp, bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(name), Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                IconButton({ copy(text) }) { Icon(Icons.Rounded.ContentCopy, stringResource(copyName)) }
            }
            SelectionContainer(Modifier.padding(end = 16.dp).heightIn(max = 240.dp).verticalScroll(rememberScrollState())) { Text(text.ifEmpty { stringResource(R.string.clash_empty) }) }
        }
    }
}

/** A version in words. One field stands for itself, of several each has its name. */
@Composable
private fun said(ws: Workspace?, fields: JsonObject): String {
    val shown = fields.keys.mapNotNull { k -> labelOf(k)?.let { k to it } }
    if (shown.isEmpty()) return if (fields.isEmpty()) "" else stringResource(R.string.clash_other)
    if (fields.size == 1 && shown[0].first in setOf("title", "name", "term", "desc", "changelog")) return valueOf(ws, shown[0].first, fields.getValue(shown[0].first))
    return shown.map { (k, label) -> stringResource(R.string.clash_field, stringResource(label), valueOf(ws, k, fields.getValue(k)).ifEmpty { stringResource(R.string.none) }) }.joinToString("\n")
}

private fun labelOf(field: String): Int? = when (field) {
    "title", "name" -> R.string.title
    "term" -> R.string.term
    "desc" -> R.string.clash_text_field
    "changelog" -> R.string.changelog
    "status" -> R.string.clash_status
    "prio" -> R.string.priority
    "maturity" -> R.string.maturity
    "markId" -> R.string.mark
    "releaseId" -> R.string.release
    "milestoneId" -> R.string.milestone
    "groupId" -> R.string.clash_group
    "projectId" -> R.string.clash_project
    "parentId" -> R.string.clash_place
    "startDate" -> R.string.starts
    "endDate", "readyPlanned" -> R.string.ends
    "tags" -> R.string.clash_labels
    else -> null
}

@Composable
private fun valueOf(ws: Workspace?, field: String, value: JsonElement): String {
    if (value is JsonArray) return value.joinToString { it.jsonPrimitive.content }
    val v = (value as? JsonPrimitive)?.contentOrNull ?: return ""
    return when (field) {
        "status" -> SetStatus.entries.find { it.name.equals(v, true) }?.let { stringResource(it.label) } ?: v
        "prio" -> stringResource(prioLabel(v.toIntOrNull() ?: 0))
        "maturity" -> Maturity.entries.find { it.key == v }?.let { stringResource(it.label) } ?: v
        "markId" -> ws?.mark(v)?.name
        "releaseId" -> ws?.release(v)?.let(::releaseLabel)
        "milestoneId" -> ws?.milestone(v)?.title
        "groupId" -> ws?.group(v)?.title
        "projectId" -> ws?.project(v)?.name
        "parentId" -> ws?.task(v)?.title ?: ws?.project(v)?.name
        "startDate", "endDate", "readyPlanned" -> dateOf(v)
        else -> v
    } ?: stringResource(R.string.untitled)
}

/** Leads back to what was put off; it stays until everything is decided. */
@Composable
internal fun ClashReminder(state: TaskerState) {
    if (!state.clashesLater || state.clashes.isEmpty()) return
    val t = LocalShell.current.tasker
    val n = state.clashes.size
    ElevatedAssistChip({ t.clashesLater(false) }, { Text(pluralStringResource(R.plurals.clash_open, n, n)) }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.CallSplit, null) })
}
