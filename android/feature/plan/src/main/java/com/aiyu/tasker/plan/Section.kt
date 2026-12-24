package com.aiyu.tasker.plan

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.*
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import com.aiyu.tasker.ui.theme.taskColors
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/** What a section of the design book has besides its text: how settled it is, which pillars it serves, its tasks and history. */
@Composable
internal fun SectionExtras(state: TaskerState, ws: Workspace, s: Task, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    val now = s.maturity ?: Maturity.Idea
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
        Maturity.entries.forEachIndexed { i, m ->
            ToggleButton(now == m, { t.patch("task", s.id, mapOf("maturity" to JsonPrimitive(m.key))) }, enabled = may, shapes = when (i) { 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes(); Maturity.entries.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes(); else -> ButtonGroupDefaults.connectedMiddleButtonShapes() }) {
                Dot(maturityColor(m)); Spacer(Modifier.width(8.dp)); Text(stringResource(m.label), maxLines = 1)
            }
        }
    }
    val pillars = state.boot?.pillars.orEmpty().filter { it.projectId == s.projectId }.sortedBy { it.order }
    if (pillars.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        pillars.forEachIndexed { i, p ->
            val on = p.id in s.pillars
            FilterChip(on, { t.patch("task", s.id, mapOf("pillars" to js(if (on) s.pillars - p.id else s.pillars + p.id))) }, { Text(p.name.ifBlank { pillarLetter(i) }) }, enabled = may, leadingIcon = { Dot(hexColor(pillarColor(i))) })
        }
    }
}

@Composable
internal fun SectionWork(state: TaskerState, ws: Workspace, s: Task, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    val tasks = ws.tasks.filter { it.sectionId == s.id && ws.isActive(it) }
    val link = stringResource(R.string.link_task)
    SectionTitle(stringResource(R.string.implementation), count = tasks.size.takeIf { it > 0 }?.let { "${tasks.count { x -> x.isDone() }}/$it" }) {
        if (may) {
            TextButton({ shell.menu(link) { listOf(MenuItem.Filter(stringResource(R.string.search))) + ws.tasks.filter { it.projectId == s.projectId && ws.isActive(it) && !ws.isDoc(it) && it.sectionId != s.id }.map { x -> MenuItem.Entry("${refText(x.ref)} ${titleOf(x.title)}", { StatusMark(shownStatus(ws, x)) }) { t.patch("task", x.id, mapOf("sectionId" to js(s.id))) } } } }) { Text(link) }
            TextButton({ shell.scope.attempt(shell) { t.goOn(t.addTask("", Place(s.projectId), fields("sectionId" to js(s.id)))) } }) { Text(stringResource(R.string.new_task)) }
        }
    }
    if (tasks.isEmpty() && s.maturity == Maturity.Settled) Hint(stringResource(R.string.settled_no_task))
    Column { for (x in tasks) ItemLine(ws, x) { if (may) IconButton({ t.patch("task", x.id, mapOf("sectionId" to JsonNull)) }) { Icon(Icons.Rounded.LinkOff, stringResource(R.string.unlink, titleOf(x.title))) } } }
    val questions = remember(s.desc) { openQuestions(s.desc) }
    if (questions.isNotEmpty()) {
        SectionTitle(stringResource(R.string.open_questions), count = questions.size.toString())
        val answer = stringResource(R.string.answer)
        Column { for (q in questions) Row(verticalAlignment = Alignment.CenterVertically) { Text(q.text, Modifier.weight(1f)); if (may) TextButton({ shell.prompt = Prompt(q.text, action = answer) { a -> t.patch("task", s.id, mapOf("desc" to JsonPrimitive(answerQuestion(s.desc, q.n, a)))) } }) { Text(answer) } } }
    }
    History(ws, s)
}

@Composable
private fun History(ws: Workspace, s: Task) {
    val api = LocalShell.current.tasker.api
    var log by remember(s.id) { mutableStateOf<List<SectionLogEntry>>(emptyList()) }
    val since = remember(ws, s.projectId) { lastPublished(ws, s.projectId) }
    LaunchedEffect(s.id, s.version) { try { log = api.sectionLog(s.id, since?.at) } catch (_: ApiException) { } }
    if (log.isEmpty()) return
    var open by remember(s.id) { mutableStateOf(false) }
    SectionTitle(if (since == null) stringResource(R.string.history) else stringResource(R.string.history_since, releaseLabel(since.release)), count = log.size.toString()) { TextButton({ open = !open }) { Text(stringResource(if (open) R.string.hide else R.string.show)) } }
    if (!open) return
    val ins = SpanStyle(MaterialTheme.taskColors.ok); val del = SpanStyle(MaterialTheme.colorScheme.error, textDecoration = TextDecoration.LineThrough)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (e in log) Column {
            Small(dateTime(e.at))
            if (e.kind == "maturity") Text(listOf(e.before, e.after).map { k -> Maturity.entries.find { it.key == k }?.let { stringResource(it.label) } ?: k }.joinToString(" → "))
            else Text(remember(e) { buildAnnotatedString { for (p in wordDiff(e.before, e.after)) when (p.kind) { DiffKind.Same -> append(p.text); DiffKind.Ins -> withStyle(ins) { append(p.text) }; DiffKind.Del -> withStyle(del) { append(p.text) } } } }, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
