package com.aiyu.tasker.library

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*

/** Titles, texts, labels with #, numbers with $. */
@Composable
fun SearchScreen(state: TaskerState, onBack: () -> Unit) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    var text by remember { mutableStateOf("") }
    var all by remember { mutableStateOf(state.scope == TaskerState.ALL) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val project = state.scope.takeIf { it != TaskerState.ALL }
    val q = remember(text) { parseQuery(text) }
    val within = state.projectIds
    val hits = remember(q, ws, all, within) { if (q.isEmpty) emptyList() else searchWorkspace(ws, q, project, all, within).take(60) }
    val pages = remember(q, ws, state.pages, all, within) { if (q.isEmpty) emptyList() else searchNotes(state.pages, q, project, all, within).take(30) }
    fun go(id: String) { onBack(); shell.tasker.reveal(id) }
    Scaffold(Modifier.sharedSurface("search"), topBar = {
        val column = if (isCompact()) Modifier else Modifier.fillMaxWidth().wrapContentWidth().widthIn(max = 720.dp)
        Row(Modifier.statusBarsPadding().then(column).padding(end = 12.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) }
            SearchField(text, stringResource(R.string.search_hint), Modifier.focusRequester(focus)) { text = it }
        }
    }) { padding ->
        Centred(720.dp) { x -> LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(start = x, end = x, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + 24.dp)) {
            if (project != null) item { FilterChip(all, { all = !all }, { Text(stringResource(R.string.all_projects)) }) }
            if (q.isEmpty) item { EmptyState(Icons.Rounded.Search, stringResource(R.string.search_title), stringResource(R.string.search_how)) }
            else if (hits.isEmpty() && pages.isEmpty()) item { EmptyState(Icons.Rounded.SearchOff, stringResource(R.string.nothing_found)) }
            items(hits, { it.item.id }) { h ->
                val x = h.item
                Hit({ StatusMark(if (x is Task) shownStatus(ws, x) else ownStatus(x)) }, titleOf(x.title), listOfNotNull("$${x.ref}", ws.project(x.projectId)?.name, if (x is Milestone) stringResource(R.string.milestone) else null).joinToString(", "), h.snippet, q.words) { go(x.id) }
            }
            if (pages.isNotEmpty()) item { SectionTitle(stringResource(R.string.pages), Modifier.padding(horizontal = 12.dp)) }
            items(pages, { it.note.id }) { h -> Hit({ Text(h.note.icon.ifEmpty { "📄" }) }, h.note.title.ifBlank { stringResource(R.string.untitled_page) }, ws.project(h.note.projectId)?.name.orEmpty(), h.snippet, q.words) { go(h.note.id) } }
        } }
    }
}

@Composable
private fun Hit(lead: @Composable () -> Unit, title: String, where: String, snippet: String?, words: List<String>, onClick: () -> Unit) = ListItem(
    { Text(marked(title, words)) }, Modifier.clip(MaterialTheme.shapes.medium).clickable(onClick = onClick), overlineContent = { Text(where) },
    supportingContent = snippet?.let { { Text(marked(it, words), maxLines = 2, overflow = TextOverflow.Ellipsis) } }, leadingContent = lead, colors = ListItemDefaults.colors(containerColor = Color.Transparent),
)

@Composable
private fun marked(text: String, words: List<String>): AnnotatedString {
    val style = SpanStyle(MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
    return buildAnnotatedString { append(text); for (r in splitMatches(text, words)) addStyle(style, r.first, r.last + 1) }
}
