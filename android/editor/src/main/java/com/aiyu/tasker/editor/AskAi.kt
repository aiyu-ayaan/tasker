package com.aiyu.tasker.editor

import com.aiyu.tasker.ui.parts.FormSheet
import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.text.AiSpot
import com.aiyu.tasker.engine.text.aiPage
import com.aiyu.tasker.ui.theme.clickHaptics
import com.aiyu.tasker.ui.parts.rememberCopy
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** As in `src/shared/ai.ts`, where the server checks them. */
private const val TEXT_MAX = 100_000
private val TONES = listOf("friendly" to R.string.ai_friendly, "professional" to R.string.ai_professional, "confident" to R.string.ai_confident, "casual" to R.string.ai_casual, "direct" to R.string.ai_direct)
private val LANGUAGES = listOf("English", "German", "French", "Spanish", "Italian", "Portuguese", "Polish", "Turkish", "Hindi", "Chinese", "Japanese")

private class Action(val id: String, @StringRes val label: Int)
private val SELECTION = listOf(
    Action("improve", R.string.ai_improve), Action("fix", R.string.ai_fix), Action("rewrite", R.string.ai_rewrite), Action("shorter", R.string.ai_shorter), Action("longer", R.string.ai_longer),
    Action("tone", R.string.ai_tone), Action("translate", R.string.ai_translate), Action("summarize", R.string.ai_summarize), Action("explain", R.string.ai_explain), Action("tasks", R.string.ai_tasks),
)
private val CODE = listOf(Action("explain", R.string.ai_explain), Action("mistakes", R.string.ai_mistakes))
private val PAGE = listOf(Action("continue", R.string.ai_continue), Action("summarize", R.string.ai_summarize_page), Action("outline", R.string.ai_outline))

/** One question and what has come of the answer. Its own object, so that late pieces do not get into the next one. */
private class Asked(val action: String, val more: String) {
    var answer by mutableStateOf("")
    var running by mutableStateOf(true)
    var cut by mutableStateOf(false)
    var error by mutableStateOf<ApiException?>(null)
    var gone by mutableStateOf(false)
}

/** The answer appears here, and the text stays as it is until the person takes it over. */
@Composable
internal fun AskAi(state: EditorState, spot: AiSpot, services: EditorServices) {
    val scope = rememberCoroutineScope()
    val copy = rememberCopy()
    var job by remember { mutableStateOf<Job?>(null) }
    var asked by remember { mutableStateOf<Asked?>(null) }
    var wants by remember { mutableStateOf<String?>(null) }
    val typed = remember { mutableStateOf("") }
    var long by remember { mutableStateOf(false) }
    val left = services.aiLeft
    val close = { state.asking = null }

    fun ask(action: String, more: String = "") {
        val text = if (spot.isPage) aiPage(state.doc, spot, action == "continue") else spot.markdown
        long = text.length > TEXT_MAX
        if (long) return
        val now = Asked(action, more)
        job?.cancel()
        asked = now
        wants = null
        job = scope.launch {
            try { now.cut = services.askAi(action, text, more) { now.answer += it } } catch (e: ApiException) { now.error = e } finally { now.running = false }
        }
    }

    FormSheet(close) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
            val a = asked
            if (a == null) Choose(spot, typed, wants, left != 0, { wants = it }, ::ask)
            else {
                Column(Modifier.fillMaxWidth().weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                    if (a.answer.isNotEmpty()) MarkdownField(a.answer, {}, services, true, "", Modifier.fillMaxWidth())
                    else if (a.running) Text(stringResource(R.string.ai_thinking), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (a.running) LinearWavyProgressIndicator(Modifier.fillMaxWidth())
                a.error?.let { Note(it.message?.takeIf { m -> it.status != 0 && m.isNotEmpty() } ?: stringResource(R.string.ai_broke_off), true) }
                if (a.cut) Note(stringResource(R.string.ai_cut), true)
                if (a.gone) Note(stringResource(R.string.ai_gone), false)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (a.running) FilledTonalButton({ job?.cancel() }) { Text(stringResource(R.string.ai_stop)) }
                    else {
                        val replaces = !spot.isPage && !spot.isCode && !a.gone
                        if (a.answer.isNotEmpty()) {
                            if (replaces) Button({ if (state.takeAnswer(spot, a.answer, true)) close() else a.gone = true }) { Text(stringResource(R.string.ai_replace)) }
                            val below = { if (state.takeAnswer(spot, a.answer, false)) close() }
                            val label = stringResource(if (spot.isPage) R.string.editor_insert else R.string.ai_insert_below)
                            if (replaces) FilledTonalButton(below) { Text(label) } else Button(below) { Text(label) }
                            TextButton({ copy(a.answer) }) { Text(stringResource(R.string.ai_copy)) }
                        }
                        TextButton({ ask(a.action, a.more) }, enabled = left != 0) { Text(stringResource(R.string.ai_again)) }
                        TextButton(close) { Text(stringResource(R.string.ai_discard)) }
                    }
                }
            }
            if (long) Note(stringResource(R.string.ai_too_long), true)
            if (left != null) Text(if (left == 0) stringResource(R.string.ai_nothing_left) else stringResource(R.string.ai_left, left), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun Note(text: String, bad: Boolean) =
    Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, if (bad) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)

@Composable
private fun ColumnScope.Choose(spot: AiSpot, draft: MutableState<String>, wants: String?, enabled: Boolean, want: (String?) -> Unit, ask: (String, String) -> Unit) {
    var typed by draft
    if (wants == null) {
        val free = { if (typed.isNotBlank() && enabled) ask("ask", typed.trim()) }
        OutlinedTextField(
            typed, { typed = it.take(4000) }, Modifier.fillMaxWidth(), label = { Text(stringResource(if (spot.isPage) R.string.ai_ask_page else R.string.ai_ask_selection)) }, maxLines = 4,
            trailingIcon = { IconButton(free, enabled = enabled && typed.isNotBlank()) { Icon(Icons.AutoMirrored.Rounded.Send, stringResource(R.string.ai_send)) } },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { free() }),
        )
    }
    Column(Modifier.fillMaxWidth().weight(1f, fill = false).verticalScroll(rememberScrollState())) {
        when (wants) {
            null -> for (a in if (spot.isPage) PAGE else if (spot.isCode) CODE else SELECTION) {
                val more = a.id == "tone" || a.id == "translate"
                Entry(stringResource(a.label), enabled, more) { if (more) want(a.id) else ask(a.id, "") }
            }
            else -> {
                TextButton({ want(null) }) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.ai_back)) }
                if (wants == "tone") for ((id, label) in TONES) Entry(stringResource(label), enabled) { ask(wants, id) }
                else for (l in LANGUAGES) Entry(l, enabled) { ask(wants, l) }
            }
        }
    }
}

@Composable
private fun Entry(label: String, enabled: Boolean, more: Boolean = false, run: () -> Unit) =
    Row(Modifier.fillMaxWidth().clickable(enabled, onClick = run).heightIn(min = 48.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
        if (more) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null)
    }
