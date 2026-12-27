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
import com.aiyu.tasker.engine.text.AiSpot
import com.aiyu.tasker.engine.text.aiPage
import com.aiyu.tasker.engine.text.linesOf
import com.aiyu.tasker.engine.text.parseMarkdown
import com.aiyu.tasker.ui.AiQuestion
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.theme.clickHaptics
import com.aiyu.tasker.ui.parts.rememberCopy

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
private val EMPTY = listOf(Action("describe", R.string.ai_describe), Action("outline", R.string.ai_outline))
/** Not an action of the server: it is asked to improve the title, and the answer becomes the title. */
private const val TITLE = "title"
private const val TITLE_MAX = 500

/** The answer appears here, and the text stays as it is until the person takes it over. */
@Composable
internal fun AskAi(state: EditorState, q: AiQuestion, services: EditorServices, close: () -> Unit) {
    val questions = LocalShell.current.ai
    val copy = rememberCopy()
    val spot = q.spot
    val left = services.aiLeft

    fun ask(action: String, more: String = "") {
        val title = services.aiTitle.orEmpty()
        val text = when {
            action == TITLE -> title
            !spot.isPage -> spot.markdown
            // Nothing is written yet: all there is to go by is the title.
            else -> aiPage(state.doc, spot, action == "continue").ifEmpty { title }
        }
        q.long = text.length > TEXT_MAX
        if (q.long) return
        questions.ask(q, action, more) { services.askAi(if (action == TITLE) "improve" else action, text, more, it) }
    }

    FormSheet(close) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
            val a = q.asked
            if (a == null) Choose(spot, actionsFor(spot, state, services), q.typed, q.wants, left != 0, { q.wants = it }, ::ask)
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
                    if (a.running) FilledTonalButton({ q.job?.cancel() }) { Text(stringResource(R.string.ai_stop)) }
                    else {
                        val forTitle = a.action == TITLE
                        val replaces = !spot.isPage && !spot.isCode && !a.gone
                        if (a.answer.isNotEmpty()) {
                            // One line, without the signs of a heading or of bold letters.
                            val title = if (forTitle) linesOf(parseMarkdown(a.answer)).joinToString(" ") { it.text }.replace(Regex("\\s+"), " ").trim().take(TITLE_MAX) else ""
                            if (forTitle) Button({ services.useTitle(title); close() }, enabled = state.writable && title.isNotEmpty()) { Text(stringResource(R.string.ai_use_title)) }
                            if (replaces) Button({ if (state.takeAnswer(spot, a.answer, true)) close() else a.gone = true }, enabled = state.writable) { Text(stringResource(R.string.ai_replace)) }
                            val below = { if (state.takeAnswer(spot, a.answer, false)) close() }
                            val label = stringResource(if (spot.isPage) R.string.editor_insert else R.string.ai_insert_below)
                            if (replaces) FilledTonalButton(below, enabled = state.writable) { Text(label) } else if (!forTitle) Button(below, enabled = state.writable) { Text(label) }
                            TextButton({ copy(a.answer) }) { Text(stringResource(R.string.ai_copy)) }
                        }
                        TextButton({ ask(a.action, a.more) }, enabled = left != 0) { Text(stringResource(R.string.ai_again)) }
                        TextButton(close) { Text(stringResource(R.string.ai_discard)) }
                    }
                }
            }
            if (q.long) Note(stringResource(R.string.ai_too_long), true)
            if (left != null) Text(if (left == 0) stringResource(R.string.ai_nothing_left) else stringResource(R.string.ai_left, left), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
    }
}

private fun actionsFor(spot: AiSpot, state: EditorState, services: EditorServices): List<Action> {
    if (!spot.isPage) return if (spot.isCode) CODE else SELECTION
    val title = services.aiTitle
    return (if (state.isEmpty && !title.isNullOrBlank()) EMPTY else PAGE) + listOfNotNull(Action(TITLE, R.string.ai_title).takeIf { !title.isNullOrBlank() })
}

@Composable
private fun Note(text: String, bad: Boolean) =
    Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, if (bad) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)

@Composable
private fun ColumnScope.Choose(spot: AiSpot, actions: List<Action>, draft: MutableState<String>, wants: String?, enabled: Boolean, want: (String?) -> Unit, ask: (String, String) -> Unit) {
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
            null -> for (a in actions) {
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
