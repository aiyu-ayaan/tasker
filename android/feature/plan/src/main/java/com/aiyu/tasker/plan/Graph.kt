package com.aiyu.tasker.plan

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay

private const val COLUMN = 200f
private const val ROW = 150f
/** The desktop lays its board out from left to right with narrower cards; its places are kept, only pulled apart. */
private const val SPREAD_X = 1.25f

/** Everything that hangs together with one task, milestone or release: what it needs above, what waits for it below. */
@Composable
fun GraphScreen(state: TaskerState, projectId: String, focusId: String?, onBack: () -> Unit) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    val may = state.mayEdit(projectId)
    val all = remember(ws, projectId) { (ws.milestones.filter { it.projectId == projectId && !it.isArchived() } + ws.tasks.filter { it.projectId == projectId && ws.isActive(it) && !ws.isDoc(it) }).associateBy { it.id } }
    val deps = remember(all) { all.values.flatMap { x -> x.deps.filter(all::containsKey).map { Edge(it, x.id) } } }
    val ids = remember(all, deps, focusId) {
        val seeds = when { focusId == null -> deps.flatMap { listOf(it.source, it.target) }; ws.release(focusId) != null -> ws.releaseMilestones(focusId).map { it.id } + ws.releaseTasks(focusId).map { it.id }; else -> listOf(focusId) }
        dependencyScope(seeds.filter(all::containsKey), deps).toList()
    }
    var saved by remember(focusId) { mutableStateOf<GraphLayout?>(if (focusId == null) GraphLayout() else null) }
    LaunchedEffect(focusId) { if (focusId != null) saved = try { shell.tasker.api.graph(focusId) } catch (_: ApiException) { GraphLayout() } }
    val moved = remember(focusId) { mutableStateMapOf<String, Offset>() }
    val at = remember(ids, deps, saved, moved.toMap()) {
        val auto = layers(ids, deps)
        ids.associateWith { id -> moved[id] ?: saved?.nodes?.get(id)?.let { Offset(it.x.toFloat() * SPREAD_X, it.y.toFloat()) } ?: Offset(auto.getValue(id).x * COLUMN, auto.getValue(id).y * ROW) }
    }
    LaunchedEffect(moved.toMap()) {
        if (moved.isEmpty() || focusId == null || !may) return@LaunchedEffect
        delay(600)
        // As on the desktop, an arrow keeps its course while neither end has moved, and what is not shown here keeps its place.
        val places = saved?.nodes.orEmpty() + at.mapValues { (_, p) -> GraphPoint(p.x.toDouble() / SPREAD_X, p.y.toDouble()) }
        val courses = saved?.edges.orEmpty().filterKeys { k -> k.split('>').none { it in moved } }
        shell.scope.attempt(shell) { shell.tasker.api.putGraph(focusId, GraphLayout(places, courses)) }
    }
    val routes = remember(at, deps, saved, moved.keys.toSet()) {
        val cards = at.mapValues { (_, p) -> GraphPoint(p.x.toDouble(), p.y.toDouble()) }
        val shown = deps.filter { it.source in cards && it.target in cards }
        // Places from the desktop run from left to right, those arranged here from top to bottom.
        val across = shown.count { at.getValue(it.target).x >= at.getValue(it.source).x + NODE_W.value }
        val down = shown.count { at.getValue(it.target).y >= at.getValue(it.source).y + NODE_H.value }
        val horizontal = across > down || across == down && saved?.edges?.isNotEmpty() == true
        shown.associateWith { e ->
            val stored = if (e.source in moved || e.target in moved) null else saved?.edges?.get("${e.source}>${e.target}")?.map { GraphPoint(it.x * SPREAD_X, it.y) }
            edgeRoute(cards.getValue(e.source), cards.getValue(e.target), cards.values, NODE_W.value.toDouble(), NODE_H.value.toDouble(), horizontal, stored)
        }
    }
    var picked by remember { mutableStateOf(focusId?.takeIf(all::containsKey)) }
    var linking by remember { mutableStateOf<String?>(null) }
    val line = MaterialTheme.colorScheme.outline
    val good = MaterialTheme.taskColors.ok
    val ofPicked = MaterialTheme.colorScheme.primary
    Scaffold(topBar = {
        TopAppBar({ Text(stringResource(R.string.dependencies)) }, navigationIcon = { IconButton(onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) } })
    }, bottomBar = {
        val x = picked?.let(all::get)
        if (x != null) Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.extraLarge.copy(bottomStart = androidx.compose.foundation.shape.CornerSize(0), bottomEnd = androidx.compose.foundation.shape.CornerSize(0))) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp), Arrangement.spacedBy(8.dp)) {
                if (linking != null) Text(stringResource(R.string.link_pick, titleOf(x.title))) else Text(titleOf(x.title), style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                    if (linking != null) TextButton({ linking = null }) { Text(stringResource(R.string.cancel)) } else {
                        Button({ onBack(); shell.tasker.goOn(x.id) }) { Text(stringResource(R.string.open_details)) }
                        if (may) FilledTonalButton({ linking = x.id }) { Text(stringResource(R.string.link_from)) }
                        for (d in x.deps.mapNotNull(all::get)) if (may) OutlinedButton({ shell.tasker.removeDependency(x.id, d.id) }) { Icon(Icons.Rounded.LinkOff, null); Spacer(Modifier.width(6.dp)); Text(titleOf(d.title), Modifier.widthIn(max = 180.dp), maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                }
            }
        }
    }) { padding ->
        if (ids.isEmpty()) EmptyState(Icons.Rounded.AccountTree, stringResource(R.string.graph_empty), stringResource(R.string.graph_empty_hint), Modifier.padding(padding))
        else if (saved != null) Board(at, deps.filter { it.source in at && it.target in at }.map { e -> e to Wire(if (e.source == picked || e.target == picked) ofPicked else if (all.getValue(e.source).isDone()) good else line, if (e.source == picked || e.target == picked) 5f else 3f) }, Modifier.padding(padding), if (may) { id, d -> moved[id] = at.getValue(id) + d } else null, focusId, routes) { id ->
            val x = all[id] ?: return@Board
            Node(ws, x, id == picked, MaterialTheme.colorScheme.surfaceContainerLow) {
                val from = linking
                if (from != null && from != id) { linking = null; shell.tasker.addDependency(id, from) } else picked = id
            }
        }
    }
}

@Composable
private fun Node(ws: Workspace, x: Item, picked: Boolean, color: Color, faded: Boolean = false, sub: Project? = null, onMenu: (() -> Unit)? = null, onClick: () -> Unit) {
    val border by animateColorAsState(if (picked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, label = "picked")
    val shape = if (x is Milestone) MaterialTheme.shapes.extraLarge else MaterialTheme.shapes.medium
    Surface(Modifier.fillMaxSize().clip(shape).rightClick { onMenu?.invoke() }.combinedClickable(onLongClick = onMenu, onClick = onClick), shape, color, border = BorderStroke(if (picked) 3.dp else 1.dp, border)) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                StatusMark(if (x is Task) shownStatus(ws, x) else ownStatus(x), size = 16.dp, faded = faded)
                sub?.let { ProjectMark(it, 8.dp) }
                Small(listOfNotNull(if (x is Milestone) stringResource(R.string.milestone) else refText(x.ref), sub?.name).joinToString(", "), Modifier.weight(1f))
                if (x is Task && x.prio != 0) PrioMark(x.prio, size = 14.dp)
            }
            Text(titleOf(x.title), style = MaterialTheme.typography.labelLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The work of the active milestones and the current release as a tree: finishing something lights up what waited for it. */
@Composable
fun SkillTreeView(state: TaskerState, padding: PaddingValues) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    if (state.scope == TaskerState.ALL) return Column(Modifier.padding(padding).padding(16.dp).atMost(480.dp)) {
        EmptyState(Icons.Rounded.AccountTree, stringResource(R.string.tree_one_project), stringResource(R.string.tree_one_project_hint))
        for (p in ws.projects) ListItem({ Text(p.name) }, Modifier.clip(MaterialTheme.shapes.medium).combinedClickable { shell.tasker.setScope(p.id) }, leadingContent = { ProjectMark(p) })
    }
    var archived by remember { mutableStateOf(false) }
    val ids = state.projectIds
    val tree = remember(ws, ids, archived) { skillTree(ws, ids, archived) }
    val byId = remember(tree) { tree.items.associateBy { it.id } }
    // Off the main thread: with hundreds of tasks the switch to this view would stand still.
    val at by produceState<Map<String, Offset>?>(null, tree.items.map { it.id }, tree.links) {
        value = withContext(Dispatchers.Default) { layers(tree.items.map { it.id }, tree.links.map { Edge(it.source, it.target) }).mapValues { (_, p) -> Offset(p.x * COLUMN, p.y * ROW) } }
    }
    val c = MaterialTheme.colorScheme
    val tasks = tree.items.filter { it is Task && it.id !in tree.outside }
    Column(Modifier.padding(top = padding.calculateTopPadding())) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            for (s in SkillState.entries) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { Dot(skillColor(s)); Small("${stringResource(s.label)} ${tasks.count { tree.state[it.id] == s }}") }
            FilterChip(archived, { archived = !archived }, { Text(stringResource(R.string.with_archive)) })
        }
        if (tree.items.isEmpty()) return EmptyState(Icons.Rounded.AccountTree, stringResource(R.string.tree_empty), stringResource(R.string.tree_empty_hint))
        val placed = at?.takeIf { p -> tree.items.all { it.id in p } } ?: return Box(Modifier.fillMaxSize(), Alignment.Center) { ContainedLoadingIndicator() }
        Board(placed, tree.links.map { l ->
            val s = linkState(l, tree.state)
            Edge(l.source, l.target) to Wire(when (s) { LinkState.Idle -> c.outlineVariant; LinkState.Lit -> c.primary.copy(alpha = .45f); LinkState.Flow -> c.primary; LinkState.Charged -> MaterialTheme.taskColors.ok }, if (s == LinkState.Flow) 5f else 3f, l.implied)
        }, focus = null) { id ->
            val x = byId[id] ?: return@Board
            val s = tree.state[id] ?: SkillState.Open
            val color by animateColorAsState(when (s) { SkillState.Done -> MaterialTheme.taskColors.ok.copy(alpha = .28f).compositeOver(c.surface); SkillState.Progress -> c.primaryContainer; SkillState.Open -> c.surfaceContainerHigh; else -> c.surfaceContainerLowest }, MaterialTheme.motionScheme.slowEffectsSpec(), label = "skill")
            Node(ws, x, id == state.selected, color, s == SkillState.Locked || s == SkillState.Waiting,
                // What a sub-project brings is marked with its project.
                x.projectId.takeIf { it != state.scope }?.let(ws::project), { shell.menu(x.title) { if (x is Task) taskMenu(shell, id) else milestoneMenu(shell, id) } }) { if (id in tree.archived) shell.tasker.reveal(id) else shell.tasker.select(id) }
        }
    }
}

private fun Color.compositeOver(b: Color) = Color(red * alpha + b.red * (1 - alpha), green * alpha + b.green * (1 - alpha), blue * alpha + b.blue * (1 - alpha))

@Composable
private fun skillColor(s: SkillState) = when (s) {
    SkillState.Locked -> MaterialTheme.colorScheme.outlineVariant
    SkillState.Waiting -> MaterialTheme.colorScheme.outline
    SkillState.Open -> MaterialTheme.colorScheme.onSurface
    SkillState.Progress -> MaterialTheme.colorScheme.primary
    SkillState.Done -> MaterialTheme.taskColors.ok
}

private val SkillState.label get() = when (this) {
    SkillState.Locked -> R.string.sk_locked
    SkillState.Waiting -> R.string.sk_waiting
    SkillState.Open -> R.string.sk_open
    SkillState.Progress -> R.string.status_progress
    SkillState.Done -> R.string.status_done
}
