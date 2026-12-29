package com.aiyu.tasker.plan

import com.aiyu.tasker.ui.parts.marked
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.staggeredgrid.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import com.aiyu.tasker.ui.theme.taskColors

/** The plan: releases with their milestones, then ideas in their groups. As a list, or as cards. */
@Composable
fun Plan(state: TaskerState, padding: PaddingValues) {
    val ws = state.ws ?: return
    val ids = state.projectIds
    var archived by rememberSaveable { mutableStateOf(false) }
    val folds = remember(ws, state.collapsed, state.hideDone) { if (state.hideDone) withFolds(ws, state.collapsed) else state.collapsed }
    val rows = remember(ws, ids, folds, state.filter, archived, state.hideDone) {
        outline(ws, ids, folds, state.filter, OutlineView.Plan, archived).filterNot { r ->
            state.hideDone && (r is OutlineRow.OfTask && r.task.isDone() || r is OutlineRow.OfMilestone && r.milestone.isDone())
        }
    }
    val plan = remember(ws, state.settings.velocity) { schedule(ws, state.settings.velocity) }
    if (state.planLayout == Layout.Cards) return PlanCards(state, ws, rows, plan, folds, archived, { archived = !archived }, padding)
    val families = remember(ws, ids) { ids.flatMap { familyColors(ws, it).entries }.associate { it.key to it.value } }
    val list = rememberLazyListState()
    LaunchedEffect(state.selected) {
        val at = rows.indexOfFirst { it.id == state.selected }
        if (at >= 0 && list.layoutInfo.visibleItemsInfo.none { it.index == at }) list.animateScrollToItem(at)
    }
    val drag = rememberDragList(list)
    val shell = LocalShell.current
    fun row(key: String) = rows.firstOrNull { it.id == key }
    // Under a filter the neighbours are hidden, and a selection has its own actions.
    drag.canLift = { key -> (row(key) as? OutlineRow.OfTask)?.task?.let { state.mayEdit(it.projectId) && !state.filter.any && state.multi.isEmpty() } == true }
    drag.menu = { key -> (row(key) as? OutlineRow.OfTask)?.task?.let { shell.menu(it.title) { taskMenu(shell, it.id) } } }
    drag.drop = drop@{ from, key, y ->
        val onto = row(key) ?: return@drop null
        val drop = taskDrop(ws, from, onto, y, state::mayEdit) ?: return@drop null
        DragOver(key, drop.where) {
            // What it went into is opened, so that it stays in sight.
            if (drop.where == NoteDrop.Into) {
                shell.tasker.setCollapsed((onto as? OutlineRow.ReleaseTasks)?.release?.id ?: onto.id, false)
                ((onto as? OutlineRow.OfRelease)?.release ?: (onto as? OutlineRow.ReleaseTasks)?.release)?.let { shell.tasker.setCollapsed(relTasksId(it.id), false) }
            }
            shell.tasker.dropTask(from, drop)
        }
    }
    CompositionLocalProvider(LocalDragList provides drag) { Centred(960.dp) { x -> LazyColumn(
        Modifier.fillMaxSize().then(drag.modifier), list,
        PaddingValues(start = x, end = x, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom()),
    ) {
        items(rows, { it.id }, { it::class }) { r -> Row(state, ws, r, plan, families, folds, archived, Modifier.animateItem(placementSpec = moves())) { archived = !archived } }
        if (rows.isEmpty()) item { EmptyState(Icons.Rounded.Checklist, stringResource(R.string.plan_empty), stringResource(R.string.no_tasks_hint)) }
    } } }
}

@Composable
private fun Row(state: TaskerState, ws: Workspace, r: OutlineRow, plan: Schedule, families: Map<String, String>, folds: Map<String, Boolean>, archived: Boolean, modifier: Modifier, toggleArchived: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val drag = LocalDragList.current
    val mark = drag?.let { Modifier.dropMark(it, r.id, if (r is OutlineRow.OfTask) 4.dp + 20.dp * r.depth.coerceAtMost(5) else 0.dp) } ?: Modifier
    val row = modifier.then(mark)
    when (r) {
        is OutlineRow.OfProject -> Row(row.fillMaxWidth().padding(start = 8.dp, top = 28.dp, bottom = 4.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            ProjectMark(r.project, 14.dp); Text(r.project.name, style = MaterialTheme.typography.headlineSmall)
        }
        is OutlineRow.Section -> {
            val gone = if (r.action == SectionAction.AddRelease) ws.releases.count { it.projectId == r.projectId && it.isArchived() } else 0
            SectionTitle(r.title?.ifBlank { null } ?: stringResource(r.kind.label), row.padding(start = 8.dp, top = 12.dp)) {
                if (gone > 0) TextButton(toggleArchived) { Text(if (archived) stringResource(R.string.hide_archived) else stringResource(R.string.show_archived, gone)) }
                if (state.mayEdit(r.projectId)) SectionAdd(shell, r)
            }
        }
        is OutlineRow.Hint -> Text(stringResource(if (r.hint == OutlineHint.NoReleases) R.string.hint_no_releases else R.string.hint_no_drafts), row.padding(horizontal = 12.dp, vertical = 12.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        is OutlineRow.OfRelease -> ReleaseHead(state, ws, r.release, plan, isCollapsed(folds, r.id), row)
        is OutlineRow.ReleaseTasks -> Head(stringResource(R.string.tasks_in_release), r.tasks.size, isCollapsed(folds, r.id, r.tasks.isEmpty()), row, { t.setCollapsed(r.id, it) })
        is OutlineRow.OfMilestone -> MilestoneHead(state, ws, r.milestone, plan.byId[r.milestone.id], isCollapsed(folds, r.id), row)
        is OutlineRow.OfGroup -> {
            val title = r.group?.let { titleOf(it.title) } ?: stringResource(R.string.unsorted)
            Head(title, r.tasks.count { !it.isDone() }, isCollapsed(folds, r.id, r.tasks.isEmpty()), row, { t.setCollapsed(r.id, it) }) { shell.menu(title) { groupMenu(shell, r.projectId, r.group) } }
        }
        is OutlineRow.Empty -> {
            val may = state.mayEdit(r.projectId)
            TextButton({ shell.scope.attempt(shell) { t.select(t.addTask("", Place(r.projectId, milestoneId = r.place.milestoneId, groupId = r.place.groupId))) } }, row.padding(start = 8.dp), may) {
                Icon(Icons.Rounded.Add, null); Spacer(Modifier.width(8.dp)); Text(stringResource(if (may) R.string.first_task else R.string.nothing_here))
            }
        }
        is OutlineRow.OfTask -> {
            val task = r.task
            val kids = ws.kids(task.id)
            Box(row) {
                families[task.id]?.let { Box(Modifier.align(Alignment.CenterStart).padding(start = 2.dp + 20.dp * r.depth.coerceAtMost(5)).size(3.dp, 22.dp).clip(MaterialTheme.shapes.extraSmall).background(hexColor(it))) }
                TaskRow(
                    ws, task, Modifier.moveActions(shell, task.id, state.mayEdit(task.projectId) && !task.doc), depth = r.depth, picked = task.id == state.selected && hasSidePane(), multi = state.multi, canEdit = state.mayEdit(task.projectId),
                    fold = if (kids.isEmpty()) null else ({ FoldButton(isCollapsed(folds, task.id), task.title) { t.setCollapsed(task.id, it) } }),
                    onMenu = { if (drag?.holds(task.id) != true) shell.menu(task.title) { taskMenu(shell, task.id) } },
                ) { t.select(task.id) }
            }
        }
    }
}

private val SectionKind.label get() = when (this) {
    SectionKind.Releases -> R.string.releases
    SectionKind.Drafts -> R.string.drafts
    SectionKind.SideQuests -> R.string.side_quests
    SectionKind.Ideas -> R.string.ideas
}

@Composable
private fun SectionAdd(shell: Shell, r: OutlineRow.Section) {
    val t = shell.tasker
    val group = if (r.action == SectionAction.AddGroup) newGroupEntry(shell, r.projectId) else null
    val newRelease = stringResource(R.string.new_release)
    val version = stringResource(R.string.version_name)
    val newMilestone = stringResource(R.string.new_milestone)
    val create = stringResource(R.string.create)
    val label = when (r.action) {
        SectionAction.AddRelease -> newRelease
        SectionAction.AddDraftMilestone -> newMilestone
        SectionAction.AddGroup -> group!!.let { (it as MenuItem.Entry).label }
        SectionAction.AddTask -> stringResource(R.string.new_task)
    }
    TextButton({
        when (r.action) {
            SectionAction.AddRelease -> shell.prompt = Prompt(newRelease, placeholder = version, action = create) { shell.scope.attempt(shell) { t.select(t.create("release", fields("projectId" to js(r.projectId), "name" to js(it)))) } }
            SectionAction.AddDraftMilestone -> shell.prompt = Prompt(newMilestone, action = create) { shell.scope.attempt(shell) { t.select(t.create("milestone", fields("projectId" to js(r.projectId), "title" to js(it)))) } }
            SectionAction.AddGroup -> (group as MenuItem.Entry).onSelect()
            SectionAction.AddTask -> shell.scope.attempt(shell) { t.select(t.addTask("", Place(r.projectId, groupId = r.place?.groupId))) }
        }
    }) { Icon(Icons.Rounded.Add, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text(label) }
}

@Composable
fun FoldButton(closed: Boolean, name: String, set: (Boolean) -> Unit) {
    val turn by animateFloatAsState(if (closed) -90f else 0f, MaterialTheme.motionScheme.fastSpatialSpec(), label = "fold")
    IconButton({ set(!closed) }, LocalDragList.current?.exempt ?: Modifier) { Icon(Icons.Rounded.ExpandMore, stringResource(if (closed) R.string.unfold else R.string.fold, titleOf(name)), Modifier.rotate(turn)) }
}

@Composable
private fun Head(title: String, count: Int, closed: Boolean, modifier: Modifier, fold: (Boolean) -> Unit, onMenu: (() -> Unit)? = null) = Row(
    modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).rightClick { onMenu?.invoke() }.combinedClickable(onLongClick = onMenu) { fold(!closed) }.padding(start = 12.dp).heightIn(min = 52.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
) {
    Text(title, Modifier.weight(1f, false), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Small(count.toString())
    Spacer(Modifier.weight(1f))
    if (onMenu != null) IconButton(onMenu) { Icon(Icons.Rounded.MoreVert, stringResource(R.string.actions_for, title)) }
    FoldButton(closed, title, fold)
}

@Composable
private fun ReleaseHead(state: TaskerState, ws: Workspace, r: Release, plan: Schedule, closed: Boolean, modifier: Modifier) {
    val shell = LocalShell.current
    val stats = remember(ws, r) { releaseStats(ws, r) }
    val status = remember(ws, r) { releaseStatus(ws, r) }
    val lines = ws.releaseMilestones(r.id).mapNotNull { plan.byId[it.id] }.filter { !it.isDone }
    val end = lines.maxOfOrNull { if (it.late) maxOf(it.end, it.forecastEnd) else it.end }
    Surface({ shell.tasker.select(r.id) }, modifier.fillMaxWidth().padding(top = 12.dp, bottom = 4.dp).sharedSurface("item-${r.id}").marked(isBeside(state.selected, r.id)), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.secondaryContainer, border = if (isBeside(state.selected, r.id)) BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else null) {
        Column(Modifier.padding(start = 16.dp, top = 6.dp, bottom = 14.dp, end = 4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(r.name.ifBlank { stringResource(R.string.no_version) }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    if (r.title.isNotEmpty()) Text(r.title, style = MaterialTheme.typography.bodyMedium)
                }
                FoldButton(closed, r.name) { shell.tasker.setCollapsed(r.id, it) }
            }
            Row(Modifier.padding(end = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                LinearWavyProgressIndicator({ if (stats.total == 0) 0f else stats.done.toFloat() / stats.total }, Modifier.weight(1f))
                Small("${stats.done}/${stats.total}", color = MaterialTheme.colorScheme.onSecondaryContainer)
            }
            FlowRow(Modifier.padding(top = 6.dp), Arrangement.spacedBy(10.dp)) {
                Small(stringResource(status.label), color = MaterialTheme.colorScheme.onSecondaryContainer)
                if (end != null && status != ReleaseStatus.Released) Small(stringResource(R.string.until, dateOf(dateFromWeeks(end).toString())), color = if (lines.any { it.late }) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSecondaryContainer)
                val stages = ws.releaseStages(r.id)
                if (stages.isNotEmpty()) Small(stringResource(R.string.channels_done, stages.count { it.doneAt != null }, stages.size), color = MaterialTheme.colorScheme.onSecondaryContainer)
            }
        }
    }
}

internal val ReleaseStatus.label get() = when (this) {
    ReleaseStatus.Planned -> R.string.rs_planned
    ReleaseStatus.Progress -> R.string.status_progress
    ReleaseStatus.Ready -> R.string.rs_ready
    ReleaseStatus.Released -> R.string.rs_released
}

@Composable
private fun MilestoneHead(state: TaskerState, ws: Workspace, m: Milestone, line: ScheduledMilestone?, closed: Boolean, modifier: Modifier) {
    val shell = LocalShell.current
    val stats = remember(ws, m) { milestoneStats(ws, m) }
    Row(
        modifier.fillMaxWidth().padding(top = 8.dp).sharedSurface("item-${m.id}").marked(isBeside(state.selected, m.id)).clip(MaterialTheme.shapes.medium).background(if (isBeside(state.selected, m.id)) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainer)
            .rightClick({ shell.menu(m.title) { milestoneMenu(shell, m.id) } }).combinedClickable(onLongClick = { shell.menu(m.title) { milestoneMenu(shell, m.id) } }) { shell.tasker.select(m.id) }.padding(start = 12.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        StatusMark(if (stats.isDone) Status.Done else ownStatus(m), size = 20.dp)
        Column(Modifier.weight(1f).padding(vertical = 10.dp), Arrangement.spacedBy(6.dp)) {
            Text(titleOf(m.title), style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Segments(ws, m, Modifier.weight(1f).height(5.dp))
                Small("${stats.done}/${stats.total}")
                if (line != null && !line.isDone) Small(stringResource(R.string.until, dateOf(dateFromWeeks(if (line.late) line.forecastEnd else line.end).toString())), color = if (line.late) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        FoldButton(closed, m.title) { shell.tasker.setCollapsed(m.id, it) }
    }
}

@Composable
internal fun Segments(ws: Workspace, x: Item, modifier: Modifier) {
    val parts = remember(ws, x) { statusSegments(ws, x).groupingBy { s -> when (s) { is Segment.Check -> if (s.done) Status.Done else Status.Open; is Segment.OfTask -> s.status } }.eachCount() }
    val order = listOf(Status.Done, Status.Progress, Status.Ready, Status.Blocked, Status.Unclear, Status.Open)
    SegBar(order.mapNotNull { s -> parts[s]?.let { (if (s == Status.Open) MaterialTheme.colorScheme.outlineVariant else statusColor(s)) to it } }, modifier)
}

/* ------------------------------------------------------------------ Cards */

@Composable
private fun PlanCards(state: TaskerState, ws: Workspace, rows: List<OutlineRow>, plan: Schedule, folds: Map<String, Boolean>, archived: Boolean, toggleArchived: () -> Unit, padding: PaddingValues) {
    LazyVerticalStaggeredGrid(
        StaggeredGridCells.Adaptive(if (isCompact()) 168.dp else 320.dp), Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom()),
        verticalItemSpacing = 8.dp, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (r in rows) when {
            r is OutlineRow.OfTask && r.task.parentId == null -> item(r.id, "card") { TaskCard(state, ws, r.task, Modifier.animateItem(placementSpec = moves())) }
            r is OutlineRow.OfTask -> {}
            else -> item(r.id, "head", StaggeredGridItemSpan.FullLine) { Row(state, ws, r, plan, emptyMap(), folds, archived, Modifier.animateItem(placementSpec = moves()), toggleArchived) }
        }
    }
}

@Composable
private fun TaskCard(state: TaskerState, ws: Workspace, t: Task, modifier: Modifier) {
    val shell = LocalShell.current
    val cover = remember(ws, t) { effectiveCover(ws, t) }
    val picked = t.id in state.multi
    val open = isBeside(state.selected, t.id)
    Surface(
        modifier.sharedSurface("task-${t.id}").marked(picked || open).clip(MaterialTheme.shapes.large).rightClick({ shell.menu(t.title) { taskMenu(shell, t.id) } }).combinedClickable(onLongClick = { shell.menu(t.title) { taskMenu(shell, t.id) } }) { if (state.multi.isNotEmpty()) shell.tasker.toggleMulti(t.id) else shell.tasker.select(t.id) },
        color = if (picked) MaterialTheme.colorScheme.primaryContainer else if (open) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column {
            if (cover != null) AsyncImage(shell.tasker.imageUrl(cover.imageId, small = true), null, Modifier.fillMaxWidth().height(96.dp), contentScale = ContentScale.Crop)
            Row(verticalAlignment = Alignment.CenterVertically) {
                StatusButton(ws, t, state.mayEdit(t.projectId))
                Small(refText(t.ref), Modifier.weight(1f))
                if (t.prio != 0) PrioMark(t.prio, Modifier.padding(end = 12.dp))
            }
            Text(titleOf(t.title), Modifier.padding(horizontal = 14.dp), style = MaterialTheme.typography.titleMedium, maxLines = 4, overflow = TextOverflow.Ellipsis)
            FlowRow(Modifier.padding(14.dp), Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) {
                effectiveMark(ws, t)?.let { Small("${it.emoji} ${it.name}") }
                for (g in effectiveTags(ws, t).tags) Tag(g)
            }
            if (ws.countedKids(t.id).isNotEmpty() || checklist(t.desc).total > 0) Segments(ws, t, Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 14.dp).height(5.dp))
        }
    }
}
