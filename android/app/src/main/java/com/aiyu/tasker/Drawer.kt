package com.aiyu.tasker

import com.aiyu.tasker.ui.parts.marked
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.pages.addPage
import com.aiyu.tasker.pages.askPage
import com.aiyu.tasker.plan.FoldButton
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor

/** The desktop's sidebar: projects with their pages, then the filters for tasks. The account and the settings stay in sight below. */
@Composable
fun Drawer(state: TaskerState, onDone: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val ws = state.ws ?: return
    val boot = state.boot ?: return
    val rail = LocalRail.current
    val open = remember(ws) { ws.tasks.filter { !it.isDone() && ws.kids(it.id).isEmpty() && ws.isActive(it) && !ws.isDoc(it) }.groupingBy { it.projectId }.eachCount() }
    val (mine, foreign) = remember(ws, boot) { ws.projects.partition { boot.access[it.id]?.owner == null } }
    val tree = remember(mine) { noteTree(mine) }
    val shared = remember(foreign) { noteTree(foreign) }
    val list = rememberLazyListState()
    val drag = rememberDragList(list)
    fun page(key: String) = state.pages.find { it.id == key }
    fun mayLift(n: Note) = state.mayEdit(n.projectId) && state.file != n.id
    drag.canLift = { key -> page(key)?.let(::mayLift) ?: (state.file == null && ws.project(key) != null && state.owns(key)) }
    drag.menu = { key ->
        val n = page(key)
        if (n != null) pageMenu(n, shell, onDone) else ws.project(key)?.let { p -> shell.menu(p.name) { projectMenu(shell, p.id, onDone) } }
    }
    drag.drop = drop@{ from, key, y ->
        val where = dropZone(y)
        if (page(from) != null) {
            val notes = state.boot?.notes.orEmpty()
            if (page(key) == null || noteDrop(notes, from, key, where) == null) return@drop null
            DragOver(key, where) { t.dropNote(from, key, where) }
        } else {
            if (projectDrop(ws.projects.filter { state.owns(it.id) }, from, key, where).isEmpty()) return@drop null
            DragOver(key, where) { t.dropProject(from, key, where) }
        }
    }
    fun LazyListScope.project(node: TreeNode<Project>, depth: Int) {
        val p = node.note
        val pages = state.pages.filter { it.projectId == p.id }
        val current = state.scope == p.id
        // Until somebody folds it, a project shows its pages while it is the one at hand.
        val closed = state.collapsed[p.id] ?: !(current || node.kids.isNotEmpty() || pages.any { it.id == state.note })
        item(p.id) {
            // With a rail the panel is narrow for its names: only the chosen project has the button, the others in their menu.
            val adds = (!rail || current) && state.mayEdit(p.id) && (pages.isNotEmpty() || p.mode != ProjectMode.Tasks)
            Entry(current, depth, { t.setScope(p.id); onDone() }, { if (!drag.holds(p.id)) shell.menu(p.name) { projectMenu(shell, p.id, onDone) } }, tight = rail,
                modifier = Modifier.dropMark(drag, p.id, 16.dp * depth).moveActions(shell, p.id, state.owns(p.id)),
            ) {
                MarkSlot { ProjectMark(p, 14.dp) }
                Column(Modifier.weight(1f)) { Text(p.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall); boot.access[p.id]?.owner?.let { Small(stringResource(R.string.shared_by, it.name)) } }
                withSubProjects(ws.projects, p.id).sumOf { open[it] ?: 0 }.takeIf { it > 0 && !(rail && adds) }?.let { Small(it.toString()) }
                // Beside a rail the two buttons stand without a gap between them.
                val folds = pages.isNotEmpty() || node.kids.isNotEmpty()
                if (adds || folds) Row(horizontalArrangement = Arrangement.spacedBy(if (rail) 0.dp else 12.dp)) {
                    if (adds) { val add = stringResource(R.string.new_page_in, p.name); IconButton({ askPage(shell, add, p.id, null, onDone) }, drag.exempt) { Icon(Icons.Rounded.Add, add) } }
                    if (folds) FoldButton(closed, p.name) { t.setCollapsed(p.id, it) }
                }
            }
        }
        if (closed) return
        node.kids.forEach { project(it, depth + 1) }
        noteTree(pages).forEach { page(it, depth + 1, state, shell, drag, onDone) }
    }
    Column(Modifier.fillMaxHeight()) {
        // With a rail nothing stands below the list: it runs to the lower edge.
        val below = if (rail) WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() else 0.dp
        CompositionLocalProvider(LocalDragList provides drag) { LazyColumn(Modifier.weight(1f).then(drag.modifier), list, contentPadding = PaddingValues(start = if (rail) 8.dp else 12.dp, top = 12.dp, end = if (rail) 8.dp else 12.dp, bottom = 12.dp + below)) {
            item {
                Row(Modifier.padding(start = 12.dp, bottom = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    TaskerMark(Modifier.size(28.dp)); Text(stringResource(R.string.tasker), Modifier.weight(1f), style = MaterialTheme.typography.headlineSmall)
                }
            }
            if (state.file == null) {
                item { SectionTitle(stringResource(R.string.projects), Modifier.padding(start = 12.dp)) { if (state.account != null) IconButton({ shell.open(Layer.NewProject(null)); onDone() }) { Icon(Icons.Rounded.Add, stringResource(R.string.new_project)) } } }
                item { Entry(state.scope == TaskerState.ALL, 0, { t.setScope(TaskerState.ALL); onDone() }, tight = rail) { MarkSlot { Icon(Icons.Rounded.Workspaces, null, Modifier.size(18.dp)) }; Text(stringResource(R.string.all_projects), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); Small(open.values.sum().toString()) } }
            }
            tree.forEach { project(it, 0) }
            if (foreign.isNotEmpty() || boot.sharedNotes.isNotEmpty()) {
                if (state.file == null) item { SectionTitle(stringResource(R.string.shared_with_me), Modifier.padding(start = 12.dp)) }
                shared.forEach { project(it, 0) }
                for (n in boot.sharedNotes) item("sn-${n.id}") { Entry(false, 0, { t.openLink(t.api.shareLink(n.id)); onDone() }) { Text(n.icon.ifEmpty { "📄" }); Column(Modifier.weight(1f)) { Text(n.title.ifBlank { stringResource(R.string.untitled_page) }); Small(stringResource(R.string.shared_by, n.owner)) } } }
            }
            if (state.view != View.Notes) filters(state, ws, shell)
            // The rail holds the trash, the settings and oneself.
            if (state.file == null && !rail) item {
                HorizontalDivider(Modifier.padding(vertical = 12.dp))
                Entry(state.view == View.Trash, 0, { t.setView(View.Trash); onDone() }) { Icon(Icons.Rounded.Delete, null); Text(stringResource(R.string.view_trash), Modifier.weight(1f)); state.trash?.entries?.size?.takeIf { it > 0 }?.let { Small(it.toString()) } }
            }
        } }
        if (!rail) {
            HorizontalDivider()
            Me(state.account, state.agents?.pending?.size ?: 0) { onDone(); shell.open(it) }
        }
    }
}

/** One width for picture, dot and emoji, so the names line up. A minimum only: an emoji in large text is never cut. */
@Composable
private fun MarkSlot(mark: @Composable () -> Unit) =
    Box(Modifier.widthIn(min = with(LocalDensity.current) { 24.sp.toDp() }.coerceAtLeast(24.dp)), Alignment.Center) { mark() }

/** Who one is, and the way to the settings: always at the foot of the drawer. */
@Composable
private fun Me(account: Account?, asks: Int, open: (Layer) -> Unit) = Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
    if (account == null) Entry(false, 0, { open(Layer.Settings) }) { Icon(Icons.Rounded.Settings, null); Text(stringResource(R.string.settings)) }
    else {
        Row(
            Modifier.weight(1f).clip(MaterialTheme.shapes.extraLarge).clickable(role = Role.Button, onClickLabel = stringResource(R.string.profile)) { open(Layer.SettingsPart(Layer.SettingsPart.Part.Profile)) }.padding(8.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Avatar(account.avatar.ifEmpty { account.name.take(1) })
            Column(Modifier.weight(1f)) {
                Text(account.name.ifEmpty { account.email }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                Text(if (account.local) stringResource(R.string.on_device) else account.email, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
            }
        }
        IconButton({ open(Layer.Settings) }) { SettingsIcon(asks) }
    }
}

/** With the number of requests of AI agents that wait for an answer. */
@Composable
internal fun SettingsIcon(asks: Int) = BadgedBox({ if (asks > 0) Badge { Text(asks.toString()) } }) { Icon(Icons.Rounded.Settings, stringResource(R.string.settings)) }

private fun pageMenu(n: Note, shell: Shell, onDone: () -> Unit) =
    shell.menu(n.title) { noteMenu(shell, n.id) { p, x, c -> addPage(shell, p?.id ?: x!!.projectId, x?.id, c); onDone() } }

private fun LazyListScope.page(node: TreeNode<Note>, depth: Int, state: TaskerState, shell: Shell, drag: DragList, onDone: () -> Unit) {
    val n = node.note
    val closed = state.collapsed[n.id] ?: true
    item(n.id) {
        Entry(
            state.note == n.id, depth, { shell.tasker.openNote(n.id); onDone() }, { if (!drag.holds(n.id)) pageMenu(n, shell, onDone) },
            modifier = Modifier.dropMark(drag, n.id, 16.dp * depth).moveActions(shell, n.id, state.mayEdit(n.projectId) && state.file != n.id),
        ) {
            Text(n.icon.ifEmpty { "📄" }); Text(n.title.ifBlank { stringResource(if (n.type == "canvas") R.string.cv_untitled else R.string.untitled_page) }, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (node.kids.isNotEmpty()) FoldButton(closed, n.title) { shell.tasker.setCollapsed(n.id, it) }
        }
    }
    if (!closed) node.kids.forEach { page(it, depth + 1, state, shell, drag, onDone) }
}

/** Counts are of what the current view shows. */
private fun LazyListScope.filters(state: TaskerState, ws: Workspace, shell: Shell) {
    val t = shell.tasker
    val f = state.filter
    val here = ws.tasks.filter { it.projectId in state.projectIds && ws.isActive(it) && !ws.isDoc(it) }
    item { SectionTitle(stringResource(R.string.status), Modifier.padding(start = 12.dp)) }
    for (s in Status.entries) item("st-$s") { Entry(f.status == s, 0, { t.setFilter(f.copy(status = s.takeIf { f.status != s })) }) { StatusMark(s); Text(stringResource(s.label), Modifier.weight(1f)); Small(here.count { ownStatus(it) == s }.toString()) } }
    if (state.scope != TaskerState.ALL) {
        item { SectionTitle(stringResource(R.string.marks), Modifier.padding(start = 12.dp)) { TextButton({ shell.open(Layer.Marks(state.scope)) }) { Text(stringResource(R.string.manage)) } } }
        for (m in marksOf(ws, state.scope)) item("m-${m.id}") { Entry(f.markId == m.id, 0, { t.setFilter(f.copy(markId = m.id.takeIf { f.markId != m.id })) }) { Text(m.emoji); Text(m.name, Modifier.weight(1f)); Small(here.count { it.markId == m.id }.toString()) } }
    }
    val tags = here.flatMap { effectiveTags(ws, it).tags }.groupingBy { it }.eachCount().entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
    if (tags.isNotEmpty()) item { SectionTitle(stringResource(R.string.labels), Modifier.padding(start = 12.dp)) }
    for ((g, n) in tags) item("g-$g") { Entry(f.tag == g, 0, { t.setFilter(f.copy(tag = g.takeIf { f.tag != g })) }) { Tag(g); Spacer(Modifier.weight(1f)); Small(n.toString()) } }
}

@Composable
private fun Entry(on: Boolean, depth: Int, onClick: () -> Unit, onMenu: (() -> Unit)? = null, tight: Boolean = false, modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) = Row(
    modifier.fillMaxWidth().clip(MaterialTheme.shapes.extraLarge).background(if (on) MaterialTheme.colorScheme.secondaryContainer else androidx.compose.ui.graphics.Color.Transparent).marked(on)
        .rightClick({ onMenu?.invoke() }).combinedClickable(onLongClick = onMenu, onClick = onClick).heightIn(min = 48.dp).padding(start = (if (tight) 12.dp else 16.dp) + 16.dp * depth, end = if (tight) 4.dp else 12.dp), Arrangement.spacedBy(if (tight) 8.dp else 12.dp), Alignment.CenterVertically, content = content,
)
