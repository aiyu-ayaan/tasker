package com.aiyu.tasker.library

import com.aiyu.tasker.ui.parts.marked
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import kotlinx.coroutines.delay

@Composable
fun Archive(state: TaskerState, padding: PaddingValues) {
    val shell = LocalShell.current
    val t = shell.tasker
    var query by remember { mutableStateOf(state.archiveQuery) }
    LaunchedEffect(query) { if (query != state.archiveQuery) { delay(300); t.searchArchive(query) } }
    val page = state.archive
    Centred(720.dp) { x -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = x, end = x, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom())) {
        item { SearchField(query, stringResource(R.string.search_archive)) { query = it } }
        if (page == null) item { Loading() }
        else if (page.entries.isEmpty()) item { EmptyState(Icons.Rounded.Inventory2, stringResource(if (query.isBlank()) R.string.archive_empty else R.string.nothing_found), if (query.isBlank()) stringResource(R.string.archive_hint) else null) }
        items(page?.entries.orEmpty(), { it.id }) { e ->
            ListItem(
                { Text(titleOf(e.title)) }, Modifier.animateItem(placementSpec = moves()).clip(MaterialTheme.shapes.medium).marked(isBeside(state.selected, e.id)).clickable { t.select(e.id) },
                supportingContent = { Text(listOfNotNull(state.ws?.project(e.projectId)?.name, e.milestoneTitle, e.parentTitle, dateOf(e.archivedAt)).joinToString(", ")) },
                leadingContent = { Icon(if (e.kind == "milestone") Icons.Rounded.Flag else Icons.Rounded.TaskAlt, null) },
                trailingContent = { if (state.mayEdit(e.projectId)) IconButton({ t.unarchive(e.kind, e.id) }) { Icon(Icons.Rounded.Unarchive, stringResource(R.string.restore)) } },
                colors = ListItemDefaults.colors(containerColor = if (isBeside(state.selected, e.id)) MaterialTheme.colorScheme.secondaryContainer else androidx.compose.ui.graphics.Color.Transparent),
            )
        }
        if (page != null && page.entries.size < page.total) item { TextButton({ t.moreArchive() }, Modifier.fillMaxWidth()) { Text(stringResource(R.string.more_entries, page.total - page.entries.size)) } }
    } }
}

@Composable
fun Trash(state: TaskerState, padding: PaddingValues) {
    val shell = LocalShell.current
    val t = shell.tasker
    val list = state.trash
    val forever = stringResource(R.string.delete_forever)
    Centred(720.dp) { x -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = x, end = x, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom())) {
        if (list == null) item { Loading() }
        else if (list.entries.isEmpty()) item { EmptyState(Icons.Rounded.Delete, stringResource(R.string.trash_empty), pluralStringResource(R.plurals.trash_days, list.days, list.days)) }
        items(list?.entries.orEmpty(), { it.id }) { e ->
            val foreverText = stringResource(R.string.delete_forever_task, titleOf(e.title))
            ListItem(
                { Text(titleOf(e.title)) }, Modifier.animateItem(placementSpec = moves()),
                supportingContent = { Text(listOfNotNull(state.ws?.project(e.projectId)?.name, e.where.ifEmpty { null }, e.taskCount.takeIf { it > 1 }?.let { pluralStringResource(R.plurals.n_tasks, it, it) }, dateOf(e.deletedAt)).joinToString(", ")) },
                leadingContent = { if (e.color != null) Dot(hexColor(e.color)) else Icon(when (e.kind) { "milestone" -> Icons.Rounded.Flag; "note" -> Icons.Rounded.Description; "image" -> Icons.Rounded.Image; "release" -> Icons.Rounded.RocketLaunch; else -> Icons.Rounded.TaskAlt }, null) },
                trailingContent = {
                    Row {
                        IconButton({ t.restoreTrash(e.id) }) { Icon(Icons.Rounded.RestoreFromTrash, stringResource(R.string.restore)) }
                        // A picture or a project cannot always be brought back: those ask first, the rest has its undo.
                        IconButton({ if (e.kind == "image" || e.kind == "project") shell.confirm = Confirm(forever, foreverText, forever) { t.purgeTrash(listOf(e.id)) } else t.purgeTrash(listOf(e.id)) }) { Icon(Icons.Rounded.DeleteForever, forever) }
                    }
                },
                colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
            )
        }
    } }
}

/** The one way to clear the whole trash; asks once, with the number of entries. */
@Composable
fun EmptyTrashButton(list: TrashList, modifier: Modifier = Modifier) {
    val shell = LocalShell.current
    val name = stringResource(R.string.empty_trash)
    val ask = pluralStringResource(R.plurals.empty_trash_ask, list.entries.size, list.entries.size)
    FilledTonalButton(
        { shell.confirm = Confirm(name, ask, name) { shell.tasker.purgeTrash(list.entries.map { it.id }) } }, modifier.heightIn(min = 48.dp),
        colors = ButtonDefaults.filledTonalButtonColors(containerColor = MaterialTheme.colorScheme.errorContainer, contentColor = MaterialTheme.colorScheme.onErrorContainer),
    ) {
        Icon(Icons.Rounded.DeleteSweep, null)
        Spacer(Modifier.width(8.dp))
        Text(name)
    }
}

@Composable
internal fun Loading() = Box(Modifier.fillMaxWidth().padding(48.dp), Alignment.Center) { ContainedLoadingIndicator() }

@Composable
internal fun SearchField(text: String, placeholder: String, modifier: Modifier = Modifier, set: (String) -> Unit) = OutlinedTextField(
    text, set, modifier.fillMaxWidth().padding(vertical = 8.dp), placeholder = { Text(placeholder) }, singleLine = true, shape = MaterialTheme.shapes.extraLarge,
    leadingIcon = { Icon(Icons.Rounded.Search, null) }, trailingIcon = { if (text.isNotEmpty()) IconButton({ set("") }) { Icon(Icons.Rounded.Close, stringResource(R.string.clear)) } },
)
