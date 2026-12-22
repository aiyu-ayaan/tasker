package com.aiyu.tasker.plan

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant

@Composable
internal fun releaseMenu(shell: Shell, id: String): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val r = state.ws?.release(id) ?: return emptyList()
    val t = shell.tasker
    val graph = MenuItem.Entry(stringResource(R.string.show_graph)) { shell.open(Layer.Graph(r.projectId, id)) }
    if (!state.mayEdit(r.projectId)) return listOf(graph)
    return listOf(
        graph,
        MenuItem.Entry(stringResource(R.string.move_up), enabled = t.canMoveBy(id, -1)) { t.moveBy(id, -1) },
        MenuItem.Entry(stringResource(R.string.move_down), enabled = t.canMoveBy(id, 1)) { t.moveBy(id, 1) },
        MenuItem.Entry(stringResource(if (r.isArchived()) R.string.unarchive else R.string.archive)) { t.patch("release", id, mapOf("archivedAt" to js(if (r.isArchived()) null else Instant.now().toString()))) },
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.delete_release), danger = true) { t.trash("release", id) },
    )
}

@Composable
internal fun ReleaseBody(state: TaskerState, ws: Workspace, r: Release) {
    val shell = LocalShell.current
    val t = shell.tasker
    val may = state.mayEdit(r.projectId)
    fun set(k: String, v: String) = t.patch("release", r.id, mapOf(k to JsonPrimitive(v)))
    val stats = remember(ws, r) { releaseStats(ws, r) }
    TitleField(r.name, stringResource(R.string.version_name), may, "name-${r.id}") { set("name", it) }
    TitleField(r.title, stringResource(R.string.title), may, "title-${r.id}", style = MaterialTheme.typography.titleLarge) { set("title", it) }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        LinearWavyProgressIndicator({ if (stats.total == 0) 0f else stats.done.toFloat() / stats.total }, Modifier.weight(1f)); Small("${stats.done}/${stats.total}")
    }
    Small(stringResource(releaseStatus(ws, r).label))
    Writing(r.id, r.desc, r.projectId, may, stringResource(R.string.describe)) { tasker, text -> tasker.patch("release", r.id, mapOf("desc" to JsonPrimitive(text))) }

    val assign = stringResource(R.string.assign_milestone)
    val milestones = ws.releaseMilestones(r.id)
    SectionTitle(stringResource(R.string.milestones), count = (milestones.size + r.archivedMilestones.size).toString()) {
        if (may) TextButton({ shell.menu(assign) {
            val free = ws.milestones.filter { it.projectId == r.projectId && !it.isArchived() && it.releaseId != r.id }
            if (free.isEmpty()) listOf(MenuItem.Head(stringResource(R.string.no_other_milestone)))
            else free.map { m -> MenuItem.Entry(titleOf(m.title)) { t.patch("milestone", m.id, mapOf("releaseId" to JsonPrimitive(r.id))) } }
        } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.assign)) }
    }
    Column {
        for (m in milestones) ItemLine(ws, m) {
            if (m.releaseId != r.id) Small(stringResource(R.string.via_dependency), Modifier.padding(end = 8.dp))
            else if (may) IconButton({ t.patch("milestone", m.id, mapOf("releaseId" to JsonNull)) }) { Icon(Icons.Rounded.Close, stringResource(R.string.take_out, titleOf(m.title))) }
        }
        for (a in r.archivedMilestones) Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { StatusMark(Status.Done, faded = true); Text(titleOf(a.title), Modifier.weight(1f)); Small("${a.done}/${a.total}") }
    }
    val tasks = ws.releaseTasks(r.id)
    if (tasks.isNotEmpty()) {
        SectionTitle(stringResource(R.string.tasks), count = tasks.size.toString())
        Column { for (x in tasks) ItemLine(ws, x) { if (may) IconButton({ t.patch("task", x.id, mapOf("releaseId" to JsonNull)) }) { Icon(Icons.Rounded.Close, stringResource(R.string.take_out, titleOf(x.title))) } } }
    }
    val bonus = remember(ws, r) { releaseBonus(ws, r) }
    if (bonus.tasks.isNotEmpty() || r.archivedBonus > 0) {
        SectionTitle(stringResource(R.string.bonus), count = (bonus.done + r.archivedBonus).toString())
        Column { for (x in bonus.tasks) ItemLine(ws, x) {} }
    }
    Stages(ws, r, may)
    ChangelogBlock(state, ws, r, may)
}

@Composable
private fun Stages(ws: Workspace, r: Release, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    val title = stringResource(R.string.new_channel)
    val hint = stringResource(R.string.channel_hint)
    val create = stringResource(R.string.create)
    SectionTitle(stringResource(R.string.publishing)) {
        if (may) TextButton({ shell.prompt = Prompt(title, placeholder = hint, action = create) { shell.scope.attempt(shell) { t.create("stage", fields("releaseId" to js(r.id), "name" to js(it))) } } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.add)) }
    }
    Column {
        for (s in ws.releaseStages(r.id)) Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(s.doneAt != null, { t.patch("stage", s.id, mapOf("doneAt" to js(if (s.doneAt == null) Instant.now().toString() else null))) }, enabled = may)
            Box(Modifier.weight(1f)) { TitleField(s.name, stringResource(R.string.channel), may, s.id, style = MaterialTheme.typography.bodyLarge, single = true) { t.patch("stage", s.id, mapOf("name" to JsonPrimitive(it))) } }
            s.doneAt?.let { Small(dateOf(it)) }
            if (may) IconButton({ t.trash("stage", s.id) }) { Icon(Icons.Rounded.Close, stringResource(R.string.remove_channel, s.name)) }
        }
    }
}

@Composable
private fun ChangelogBlock(state: TaskerState, ws: Workspace, r: Release, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    var data by remember(r.id) { mutableStateOf<ChangelogData?>(null) }
    // Read again after every change: the server decides which finished tasks belong to it.
    LaunchedEffect(r.id, ws) { try { data = t.api.changelog(r.id) } catch (e: ApiException) { if (data == null) shell.failed(e) } }
    val log = data?.let { d -> remember(d, ws) { buildChangelog(d.tasks, ws.headings.filter { it.releaseId == r.id }) } }
    val copy = rememberCopy()
    val noVersion = stringResource(R.string.no_version)
    val untitled = stringResource(R.string.untitled)
    SectionTitle(stringResource(R.string.changelog), count = log?.items?.count { it is ChangelogItem.Entry }?.toString()) {
        if (log != null) IconButton({ copy(changelogMarkdown(r, log.items, noVersion, untitled)) }) { Icon(Icons.Rounded.ContentCopy, stringResource(R.string.copy_markdown)) }
        if (may) TextButton({ shell.scope.attempt(shell) { t.create("heading", fields("releaseId" to js(r.id), "title" to js(""))) } }) { Text(stringResource(R.string.add_heading)) }
    }
    if (log == null) return Box(Modifier.fillMaxWidth(), Alignment.Center) { LoadingIndicator() }
    fun move(i: Int, by: Int) {
        val id = log.items[i].id
        val before = if (by < 0) log.items[i - 1].id else log.items.getOrNull(i + 2)?.id
        for ((x, order) in reorderChangelog(log.items, id, before)) when (x) {
            is ChangelogItem.Heading -> t.patch("heading", x.id, mapOf("order" to JsonPrimitive(order)))
            is ChangelogItem.Entry -> t.patch("task", x.id, mapOf("changelogOrder" to JsonPrimitive(order)))
        }
    }
    Column {
        log.items.forEachIndexed { i, x ->
            key(x.id) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f).padding(vertical = 10.dp)) {
                        when (x) {
                            is ChangelogItem.Heading -> TitleField(x.heading.title, stringResource(R.string.heading), may, x.id, style = MaterialTheme.typography.titleMedium, single = true) { t.patch("heading", x.id, mapOf("title" to JsonPrimitive(it))) }
                            is ChangelogItem.Entry -> TitleField(x.task.changelog, titleOf(x.task.title), may && ws.task(x.id) != null, x.id, style = MaterialTheme.typography.bodyLarge.copy(textDecoration = if (x.task.status == SetStatus.Done) null else TextDecoration.None)) { t.patch("task", x.id, mapOf("changelog" to JsonPrimitive(it))) }
                        }
                    }
                    if (may) {
                        IconButton({ move(i, -1) }, enabled = i > 0) { Icon(Icons.Rounded.KeyboardArrowUp, stringResource(R.string.move_up)) }
                        IconButton({ move(i, 1) }, enabled = i < log.items.lastIndex) { Icon(Icons.Rounded.KeyboardArrowDown, stringResource(R.string.move_down)) }
                        if (x is ChangelogItem.Heading) IconButton({ t.trash("heading", x.id) }) { Icon(Icons.Rounded.Close, stringResource(R.string.remove_heading)) }
                    }
                }
            }
        }
    }
    if (log.undecided.isNotEmpty()) {
        Hint(pluralStringResource(R.plurals.undecided, log.undecided.size, log.undecided.size))
        Column {
            for (x in log.undecided) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Text(titleOf(x.title), Modifier.weight(1f))
                if (may) {
                    TextButton({ t.patch("task", x.id, mapOf("changelog" to JsonPrimitive(x.title))) }) { Text(stringResource(R.string.take_title)) }
                    TextButton({ t.patch("task", x.id, mapOf("changelogSkip" to JsonPrimitive(true))) }) { Text(stringResource(R.string.technical)) }
                }
            }
        }
    }
}
