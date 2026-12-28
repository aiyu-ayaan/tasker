package com.aiyu.tasker

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import com.aiyu.tasker.engine.logic.switched
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.engine.text.aiSpot
import com.aiyu.tasker.engine.text.linesOf
import com.aiyu.tasker.engine.text.parseMarkdown
import com.aiyu.tasker.library.Sheet
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import kotlinx.serialization.json.JsonPrimitive

/** A thought caught quickly: the first line is the title, the rest the description. */
@Composable
fun QuickAdd(state: TaskerState, onClose: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val ws = state.ws ?: return
    var text by remember { mutableStateOf("") }
    var place by remember { mutableStateOf(Place(projectId = t.projectFor(true))) }
    var prio by remember { mutableIntStateOf(0) }
    var tags by remember { mutableStateOf(emptyList<String>()) }
    val project = ws.project(place.projectId)
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val dictate = rememberDictation { text = listOf(text, it).filter(String::isNotBlank).joinToString(" ") }
    val godot = state.boot?.addons?.find { it.projectId == place.projectId }
    fun add(open: Boolean, refine: Boolean = false, ask: Boolean = false) {
        val lines = text.trim().lines()
        shell.scope.attempt(shell) {
            val id = t.addTask(lines.first().take(500), place, fields("desc" to js(lines.drop(1).joinToString("\n").trim()), "prio" to JsonPrimitive(prio), "tags" to js(tags)))
            if (refine) t.refineInGodot(id, null)
            if (open) t.select(id)
            // The sheet waits in the task until its text can be written in.
            if (ask) parseMarkdown(text.trim().lines().drop(1).joinToString("\n").trim()).let { d -> linesOf(d).last().let { l -> shell.ai.open(id, aiSpot(d, l.path, l.text.length, l.text.length)) } }
        }
        onClose()
    }
    Sheet(stringResource(R.string.new_task), onClose) {
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().focusRequester(focus), placeholder = { Text(stringResource(R.string.quick_hint)) }, shape = MaterialTheme.shapes.large, maxLines = 8, trailingIcon = dictate?.let { d -> { IconButton(d) { Icon(Icons.Rounded.Mic, stringResource(R.string.dictate)) } } })
        val projects = stringResource(R.string.projects); val into = stringResource(R.string.move_to); val prioText = stringResource(R.string.priority); val labels = stringResource(R.string.labels)
        Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
            AssistChip({ shell.menu(projects) { ws.projects.filter { state.mayEdit(it.id) }.map { p -> MenuItem.Entry(p.name, { ProjectMark(p) }, p.id == place.projectId) { place = Place(projectId = p.id); tags = emptyList() } } } }, { Text(project?.name ?: projects) }, leadingIcon = { ProjectMark(project) })
            AssistChip({ place.projectId?.let { id -> shell.menu(into) { placeMenu(shell, ws, id, null) { place = it } } } }, { Text(ws.milestone(place.milestoneId)?.title ?: ws.group(place.groupId)?.title ?: ws.release(place.releaseId)?.name ?: stringResource(R.string.unsorted)) }, leadingIcon = { Icon(Icons.Rounded.Inbox, null, Modifier.size(18.dp)) })
            AssistChip({ shell.menu(prioText) { (0..3).map { p -> MenuItem.Entry(stringResource(prioLabel(p)), { PrioMark(p) }, p == prio) { prio = p } } } }, { Text(if (prio == 0) prioText else stringResource(prioLabel(prio))) }, leadingIcon = { PrioMark(prio) })
            AssistChip({ place.projectId?.let { id -> shell.menu(labels) { tagMenu(ws, id, tags) { g, on -> tags = if (on) (tags + g).distinct() else tags - g } } } }, { Text(if (tags.isEmpty()) labels else tags.joinToString()) }, leadingIcon = { Icon(Icons.Rounded.Sell, null, Modifier.size(18.dp)) })
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Button({ add(false) }, enabled = text.isNotBlank() && project != null) { Text(stringResource(R.string.create)) }
            TextButton({ add(true) }, enabled = text.isNotBlank() && project != null) { Text(stringResource(R.string.create_open)) }
            if (project != null && t.canAskAi(project.id)) TextButton({ add(true, ask = true) }, enabled = text.isNotBlank()) { Text(stringResource(R.string.create_ask_ai)) }
            if (godot != null) TextButton({ add(false, true) }, enabled = text.isNotBlank()) { Text(stringResource(R.string.create_refine)) }
        }
    }
}

@Composable
fun NewProject(state: TaskerState, parentId: String?, onClose: () -> Unit) {
    val parent = state.ws?.project(parentId)
    Sheet(if (parent == null) stringResource(R.string.new_project) else stringResource(R.string.new_project_in, parent.name), onClose) {
        NewProjectForm(parent, onClose)
        if (parent == null) GithubRestoreButton(state, onClose)
    }
}

/** The name is all that is asked. What goes in it is behind the icon, as most take everything. [parent]: what lies under a project begins like it. */
@Composable
fun NewProjectForm(parent: Project?, onDone: () -> Unit) {
    val shell = LocalShell.current
    val layer = Layer.NewProject(parent?.id)
    var name by shell.draft(layer, "name", "")
    var mode by shell.draft(layer, "mode", parent?.mode ?: ProjectMode.Both)
    var types by shell.draft(layer, "types", parent?.noteTypes ?: NoteTypes.Both)
    var open by shell.draft(layer, "open", false)
    val create = { if (name.isNotBlank()) { shell.scope.attempt(shell) { shell.tasker.addProject(name.trim(), mode, parent?.id, types) }; onDone() } }
    OutlinedTextField(
        name, { name = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.project_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium,
        trailingIcon = { FilledTonalIconToggleButton(open, { open = it }, colors = IconButtonDefaults.filledTonalIconToggleButtonColors(containerColor = Color.Transparent)) { Icon(Icons.Rounded.Tune, stringResource(R.string.project_for)) } },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done), keyboardActions = KeyboardActions { create() },
    )
    AnimatedVisibility(open) {
        Column {
            for (tasks in listOf(true, false)) {
                val next = mode.switched(tasks)
                val on = mode != if (tasks) ProjectMode.Notes else ProjectMode.Tasks
                Row(Modifier.fillMaxWidth().toggleable(on, enabled = next != null, role = Role.Switch) { mode = next!! }.heightIn(min = 56.dp).padding(horizontal = 4.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                    Text(stringResource(if (tasks) R.string.tasks else R.string.pages), style = MaterialTheme.typography.bodyLarge)
                    Switch(on, null, enabled = next != null)
                }
            }
            AnimatedVisibility(mode != ProjectMode.Tasks) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
                    NoteTypes.entries.forEachIndexed { i, k -> ToggleButton(k == types, { types = k }, Modifier.weight(1f), shapes = when (i) { 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes(); 2 -> ButtonGroupDefaults.connectedTrailingButtonShapes(); else -> ButtonGroupDefaults.connectedMiddleButtonShapes() }) { Text(stringResource(k.label), maxLines = 1) } }
                }
            }
        }
    }
    Button(create, enabled = name.isNotBlank()) { Text(stringResource(R.string.create)) }
}

/** The other way to a new project; also for the first one. */
@Composable
fun GithubRestoreButton(state: TaskerState, onOpen: () -> Unit = {}) {
    val shell = LocalShell.current
    if (state.github?.on == true) TextButton({ onOpen(); shell.open(Layer.GithubRestore) }) { Text(stringResource(R.string.github_restore)) }
}

/** What can be done with several tasks at once. */
@Composable
fun BulkBar(state: TaskerState, modifier: Modifier = Modifier) {
    val shell = LocalShell.current
    val t = shell.tasker
    val ws = state.ws ?: return
    val tasks = state.multi.mapNotNull(ws::task)
    val one = tasks.map { it.projectId }.distinct().singleOrNull()
    val status = stringResource(R.string.status); val prio = stringResource(R.string.priority); val mark = stringResource(R.string.mark); val labels = stringResource(R.string.labels); val move = stringResource(R.string.move_to); val more = stringResource(R.string.more)
    HorizontalFloatingToolbar(true, modifier, FloatingToolbarDefaults.vibrantFloatingToolbarColors()) {
        IconButton({ t.setMulti(emptySet()) }) { Icon(Icons.Rounded.Close, stringResource(R.string.clear_selection)) }
        Text(pluralStringResource(R.plurals.selected_n, tasks.size, tasks.size), Modifier.align(Alignment.CenterVertically), style = MaterialTheme.typography.labelLarge)
        IconButton({ shell.menu(status) { SetStatus.entries.map { s -> MenuItem.Entry(stringResource(s.label), { StatusMark(s.shown()) }) { t.bulk(Bulk.SetStatus(s)) } } } }) { Icon(Icons.Rounded.TaskAlt, status) }
        IconButton({ shell.menu(prio) { (0..3).map { p -> MenuItem.Entry(stringResource(prioLabel(p)), { PrioMark(p) }) { t.bulk(Bulk.Prio(p)) } } } }) { Icon(Icons.Rounded.SignalCellularAlt, prio) }
        IconButton({ shell.menu(move) { if (one != null) placeMenu(shell, ws, one, null) { t.bulk(Bulk.Move(it)) } else ws.projects.filter { state.mayEdit(it.id) }.map { p -> MenuItem.Entry(p.name) { t.bulk(Bulk.Move(Place(projectId = p.id))) } } } }) { Icon(Icons.Rounded.DriveFileMove, move) }
        IconButton({ shell.menu(more) {
            listOfNotNull(
                one?.let { id -> MenuItem.Entry(mark, sub = { markMenu(shell, ws, id, "") { t.bulk(Bulk.SetMark(it)) } }) },
                MenuItem.Entry(labels, sub = { val now = tasks.mapNotNull { x -> t.state.collectAsState().value.ws?.task(x.id) }; tagMenu(ws, one ?: tasks.first().projectId, now.map { it.tags.toSet() }.reduceOrNull(Set<String>::intersect).orEmpty()) { g, on -> t.bulk(Bulk.Tag(g, on)) } }),
                MenuItem.Entry(stringResource(R.string.group_selected), enabled = one != null) { t.groupSelected() },
                MenuItem.Line,
                MenuItem.Entry(stringResource(R.string.archive)) { t.bulk(Bulk.Archive) },
                MenuItem.Entry(stringResource(R.string.to_trash), danger = true) { t.bulk(Bulk.Trash) },
            )
        } }) { Icon(Icons.Rounded.MoreVert, more) }
    }
}
