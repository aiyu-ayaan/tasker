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
    key(c.key) {
        // Outside the sheet, so that it survives turning the device.
        var anew by rememberSaveable { mutableStateOf<String?>(null) }
        val mine = said(state.ws, c.mine)
        val theirs = said(state.ws, c.theirs)
        FormSheet({ t.clashesLater(true) }) {
            Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp), Arrangement.spacedBy(12.dp)) {
                Text(stringResource(if (c.gone) R.string.clash_gone else R.string.clash_title, titleOf(c.title)), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                if (state.clashes.size > 1) Text(stringResource(R.string.clash_more, state.clashes.size - 1), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                Text(
                    if (c.gone) stringResource(if (c.trashId == null) R.string.clash_not_in_trash else R.string.clash_gone_hint)
                    else stringResource(R.string.clash_hint, stringResource(c.mine.keys.singleOrNull()?.let(::labelOf) ?: if ("projectId" in c.mine || "milestoneId" in c.mine) R.string.clash_place else R.string.clash_other)),
                )
                Versions(mine, theirs.takeIf { !c.gone })
                anew?.let { text ->
                    OutlinedTextField(text, { anew = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.clash_anew)) }, shape = MaterialTheme.shapes.medium, maxLines = 10)
                }
                FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End)) {
                    val written = anew
                    val long = c.text == "desc"
                    if (written != null) {
                        TextButton({ anew = null }) { Text(stringResource(R.string.back)) }
                        Button(
                            { t.answer(c, Answer.New(if (long) written else written.replace(Regex("\\s+"), " ").trim()), "$mine\n\n$theirs") },
                            enabled = long || c.text == "changelog" || written.isNotBlank(),
                        ) { Text(stringResource(R.string.clash_save_anew)) }
                        return@FlowRow
                    }
                    TextButton({ t.clashesLater(true) }) { Text(stringResource(R.string.clash_later)) }
                    if (c.gone) {
                        OutlinedButton({ t.answer(c, Answer.Theirs, mine) }) { Text(stringResource(R.string.clash_leave_deleted)) }
                        if (c.trashId != null) OutlinedButton({ t.answer(c, Answer.Mine) }) { Text(stringResource(R.string.clash_keep)) }
                        return@FlowRow
                    }
                    c.text?.let { field -> TextButton({ anew = c.both ?: c.mineOf(field) }) { Text(stringResource(R.string.clash_anew)) } }
                    if (c.both != null) OutlinedButton({ t.answer(c, Answer.Both) }) { Text(stringResource(R.string.clash_keep_both)) }
                    OutlinedButton({ t.answer(c, Answer.Theirs, mine) }) { Text(stringResource(R.string.clash_keep_theirs)) }
                    OutlinedButton({ t.answer(c, Answer.Mine, theirs) }) { Text(stringResource(R.string.clash_keep_mine)) }
                }
            }
        }
    }
}

/** Side by side where the words have room, large letters need more of it. Without [theirs] it is deleted there. */
@Composable
private fun Versions(mine: String, theirs: String?) = BoxWithConstraints {
    if (theirs != null && maxWidth / LocalDensity.current.fontScale >= 440.dp) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Version(R.string.clash_mine, mine, Modifier.weight(1f))
        Version(R.string.clash_theirs, theirs, Modifier.weight(1f))
    } else Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Version(R.string.clash_mine, mine, Modifier.fillMaxWidth())
        if (theirs != null) Version(R.string.clash_theirs, theirs, Modifier.fillMaxWidth())
    }
}

@Composable
private fun Version(name: Int, text: String, modifier: Modifier) {
    val copy = rememberCopy()
    Surface(modifier, MaterialTheme.shapes.medium, MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column(Modifier.padding(start = 16.dp, bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(name), Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                IconButton({ copy(text) }) { Icon(Icons.Rounded.ContentCopy, stringResource(R.string.clash_copy_of, stringResource(name))) }
            }
            SelectionContainer(Modifier.padding(end = 16.dp).heightIn(max = 240.dp).verticalScroll(rememberScrollState())) { Text(text.ifEmpty { stringResource(R.string.none) }) }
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
    "desc" -> R.string.clash_description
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
    "upNext" -> R.string.up_next
    else -> null
}

@Composable
private fun valueOf(ws: Workspace?, field: String, value: JsonElement): String {
    if (value is JsonArray) return value.joinToString { it.jsonPrimitive.content }
    val v = (value as? JsonPrimitive)?.contentOrNull ?: return ""
    return when (field) {
        "upNext" -> stringResource(if (v == "true") R.string.clash_yes else R.string.clash_no)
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
    ElevatedAssistChip({ t.clashesLater(false) }, { Text(stringResource(R.string.clash_waiting, state.clashes.size)) }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.CallSplit, null) })
}
