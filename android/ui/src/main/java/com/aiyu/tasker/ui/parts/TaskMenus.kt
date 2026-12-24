package com.aiyu.tasker.ui.parts

import com.aiyu.tasker.engine.store.Tasker
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.Bulk
import com.aiyu.tasker.engine.store.Place
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject

/* The menus of `src/client/ui/rowMenu.ts` and `cellMenu.ts`. */

fun js(v: String?): JsonElement = if (v == null) JsonNull else JsonPrimitive(v)
fun js(v: List<String>): JsonElement = JsonArray(v.map(::JsonPrimitive))

/** Opens [id] from something that is open, so that back returns to it. */
fun Tasker.goOn(id: String?) = step { select(id) }

/** Asks the server for something new; what goes wrong is said at the bottom of the screen. */
fun CoroutineScope.attempt(shell: Shell, what: suspend () -> Unit) {
    launch { try { what() } catch (e: ApiException) { shell.failed(e) } }
}

@Composable
fun statusMenu(shell: Shell, id: String): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val ws = state.ws ?: return emptyList()
    val t = ws.task(id) ?: return emptyList()
    val refused = if (t.isDone()) null else doneRefusal(ws, t)
    return listOfNotNull(refusal(refused)?.let { MenuItem.Head(it) }) + SetStatus.entries.map { s ->
        MenuItem.Entry(stringResource(s.label), { StatusMark(s.shown()) }, t.status == s, enabled = s != SetStatus.Done || refused == null) {
            shell.tasker.patch("task", id, mapOf("status" to JsonPrimitive(s.name.lowercase())))
        }
    }
}

@Composable
fun refusal(r: Refusal?): String? = when (r) {
    null -> null
    is Refusal.OpenBelow -> pluralStringResource(R.plurals.refused_open, r.count, r.count)
    is Refusal.SubtasksFirst -> pluralStringResource(R.plurals.refused_open, r.count, r.count)
    is Refusal.Blocked -> stringResource(R.string.refused_blocked, r.reason)
    is Refusal.Locked -> stringResource(R.string.refused_locked, r.by?.title.orEmpty())
    Refusal.HasSubtasks -> stringResource(R.string.refused_subtasks)
    Refusal.WaitsForOthers -> stringResource(R.string.refused_waits)
    Refusal.NotReady -> stringResource(R.string.refused_not_ready)
}

@Composable
fun prioMenu(shell: Shell, t: Task): List<MenuItem> = (0..3).map { p ->
    MenuItem.Entry(stringResource(prioLabel(p)), { PrioMark(p) }, t.prio == p) { shell.tasker.patch("task", t.id, mapOf("prio" to JsonPrimitive(p))) }
}

@Composable
fun markMenu(shell: Shell, ws: Workspace, projectId: String, current: String?, pick: (Mark?) -> Unit): List<MenuItem> =
    listOf(MenuItem.Entry(stringResource(R.string.none), check = current == null) { pick(null) }) +
        marksOf(ws, projectId).map { m -> MenuItem.Entry("${m.emoji} ${m.name}", check = current == m.id) { pick(m) } } +
        MenuItem.Line + MenuItem.Entry(stringResource(R.string.manage_marks)) { shell.open(Layer.Marks(projectId)) }

@Composable
fun tagMenu(ws: Workspace, projectId: String, has: Collection<String>, toggle: (String, Boolean) -> Unit): List<MenuItem> =
    listOf(MenuItem.Input(stringResource(R.string.new_label)) { toggle(it.removePrefix("#").take(60), true) }) +
        projectTags(ws, listOf(projectId)).map { g -> MenuItem.Entry(g, { Tag(g) }, g in has, keep = true) { toggle(g, g !in has) } }

/** Every place a task can go to in its project. */
@Composable
fun placeMenu(shell: Shell, ws: Workspace, projectId: String, self: Task?, go: (Place) -> Unit): List<MenuItem> {
    val unsorted = stringResource(R.string.unsorted)
    val milestones = ws.milestones.filter { it.projectId == projectId && !it.isArchived() }.sortedBy { if (it.planned) it.qorder else 1e9 + it.order }
    return listOf(
        MenuItem.Filter(stringResource(R.string.search)),
        MenuItem.Entry(unsorted, check = self != null && isLooseRoot(self) && self.releaseId == null) { go(Place(projectId = projectId)) },
    ) + groupsOf(ws, projectId).map { g ->
        MenuItem.Entry(g.title, check = self?.parentId == null && self?.groupId == g.id) { go(Place(projectId = projectId, groupId = g.id)) }
    } + (if (milestones.isEmpty()) emptyList() else listOf(MenuItem.Head(stringResource(R.string.milestones)))) + milestones.map { m ->
        MenuItem.Entry(titleOf(m.title), check = self?.parentId == null && self?.milestoneId == m.id) { go(Place(projectId = projectId, milestoneId = m.id)) }
    } + activeReleases(ws, projectId).let { list ->
        if (list.isEmpty()) emptyList() else listOf(MenuItem.Head(stringResource(R.string.releases))) + list.map { r ->
            MenuItem.Entry(releaseLabel(r), check = self?.releaseId == r.id) { go(Place(projectId = projectId, releaseId = r.id)) }
        }
    }
}

@Composable
private fun projectsMenu(ws: Workspace, mayEdit: (String) -> Boolean, current: String, go: (String) -> Unit): List<MenuItem> =
    ws.projects.filter { mayEdit(it.id) }.map { p -> MenuItem.Entry(p.name, check = p.id == current, enabled = p.id != current) { go(p.id) } }

@Composable
fun taskMenu(shell: Shell, id: String): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val ws = state.ws ?: return emptyList()
    val t = ws.task(id) ?: return emptyList()
    val tasker = shell.tasker
    val scope = shell.scope
    val copy = rememberCopy()
    val open = MenuItem.Entry(stringResource(R.string.open_details)) { tasker.goOn(id) }
    val copyRef = MenuItem.Entry(stringResource(R.string.copy_ref, t.ref)) { copy("$${t.ref}") }.takeIf { t.ref != 0 }
    if (!state.mayEdit(t.projectId)) return listOfNotNull(open, copyRef)
    val doc = ws.isDoc(t)
    val beside = container(t)
    val rename = stringResource(R.string.rename)
    val save = stringResource(R.string.save)
    val forever = stringResource(R.string.delete_forever)
    val foreverText = stringResource(R.string.delete_forever_task, titleOf(t.title))
    return buildList {
        add(open)
        add(MenuItem.Entry(stringResource(R.string.select)) { tasker.toggleMulti(id) })
        if (!doc) add(MenuItem.Entry(stringResource(R.string.show_graph)) { shell.open(Layer.Graph(t.projectId, id)) })
        add(MenuItem.Entry(rename) { shell.prompt = Prompt(rename, t.title, action = save) { tasker.patch("task", id, mapOf("title" to JsonPrimitive(it))) } })
        copyRef?.let(::add)
        if (!doc) {
            add(MenuItem.Line)
            add(MenuItem.Entry(stringResource(R.string.status), sub = { statusMenu(shell, id) }))
            add(MenuItem.Entry(stringResource(R.string.priority), sub = { prioMenu(shell, t) }))
            add(MenuItem.Entry(stringResource(if (t.upNext) R.string.up_next_off else R.string.up_next_on), enabled = !t.isDone()) { tasker.patch("task", id, mapOf("upNext" to JsonPrimitive(!t.upNext))) })
        }
        add(MenuItem.Entry(stringResource(R.string.mark), sub = { markMenu(shell, ws, t.projectId, t.markId) { tasker.patch("task", id, mapOf("markId" to js(it?.id))) } }))
        add(MenuItem.Entry(stringResource(R.string.labels), sub = {
            val now = state.ws?.task(id) ?: t
            tagMenu(ws, t.projectId, now.tags) { g, on -> tasker.patch("task", id, mapOf("tags" to js(if (on) (now.tags + g).distinct() else now.tags - g))) }
        }))
        add(MenuItem.Line)
        add(MenuItem.Entry(stringResource(if (doc) R.string.new_section_below else R.string.new_task_below)) {
            scope.attempt(shell) { tasker.goOn(tasker.addTask("", Place(t.projectId, t.parentId, beside.milestoneId, beside.groupId, doc = t.doc && t.parentId == null, index = siblings(ws, t).indexOf(t) + 1))) }
        })
        add(MenuItem.Entry(stringResource(if (doc) R.string.new_subsection else R.string.new_subtask)) { scope.attempt(shell) { tasker.goOn(tasker.addTask("", Place(t.projectId, parentId = id))) } })
        add(MenuItem.Line)
        if (!doc) add(MenuItem.Entry(stringResource(R.string.move_to), sub = { placeMenu(shell, ws, t.projectId, t) { tasker.move(id, it) } }))
        add(MenuItem.Entry(stringResource(R.string.move_to_project), sub = { projectsMenu(ws, state::mayEdit, t.projectId) { tasker.move(id, Place(projectId = it, doc = doc)) } }))
        if (!doc) {
            add(MenuItem.Entry(stringResource(R.string.move_up), enabled = tasker.canMoveBy(id, -1)) { tasker.moveBy(id, -1) })
            add(MenuItem.Entry(stringResource(R.string.move_down), enabled = tasker.canMoveBy(id, 1)) { tasker.moveBy(id, 1) })
            add(MenuItem.Entry(stringResource(R.string.indent)) { tasker.indent(id) })
            add(MenuItem.Entry(stringResource(R.string.outdent), enabled = t.parentId != null) { tasker.outdent(id) })
        }
        add(MenuItem.Line)
        add(MenuItem.Entry(stringResource(R.string.duplicate)) { tasker.duplicate(id) })
        if (!doc) {
            add(MenuItem.Entry(stringResource(R.string.to_milestone), enabled = ws.kids(id).isNotEmpty()) { tasker.toMilestone(id) })
            add(MenuItem.Entry(stringResource(R.string.checkboxes_to_subtasks), enabled = convertibleItems(t.desc).isNotEmpty()) { tasker.toSubtasks(id) })
        }
        add(MenuItem.Entry(stringResource(R.string.archive)) { tasker.archive("task", id) })
        add(MenuItem.Line)
        add(MenuItem.Entry(stringResource(R.string.to_trash), danger = true) { tasker.trash("task", id) })
        add(MenuItem.Entry(forever, danger = true) { shell.confirm = Confirm(forever, foreverText, forever) { tasker.destroy("task", id) } })
    }
}

@Composable
fun milestoneStatusMenu(shell: Shell, m: Milestone): List<MenuItem> = listOf(SetStatus.Open, SetStatus.Progress, SetStatus.Done).map { s ->
    MenuItem.Entry(stringResource(s.label), { StatusMark(s.shown()) }, m.status == s) { shell.tasker.setMilestoneStatus(m.id, s) }
}

@Composable
fun releasePick(shell: Shell, ws: Workspace, m: Milestone): List<MenuItem> =
    listOf(MenuItem.Entry(stringResource(R.string.no_release), check = m.releaseId == null) { shell.tasker.patch("milestone", m.id, mapOf("releaseId" to JsonNull)) }) +
        ws.releases.filter { it.projectId == m.projectId && (it.id == m.releaseId || !it.isArchived() && releaseStatus(ws, it) != ReleaseStatus.Released) }.sortedBy { it.order }
            .map { r -> MenuItem.Entry(releaseLabel(r), check = r.id == m.releaseId) { shell.tasker.patch("milestone", m.id, mapOf("releaseId" to JsonPrimitive(r.id))) } } +
        MenuItem.Line + MenuItem.Entry(stringResource(R.string.release_from_it)) { shell.tasker.releaseFrom(m.id) }

@Composable
fun milestoneMenu(shell: Shell, id: String): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val ws = state.ws ?: return emptyList()
    val m = ws.milestone(id) ?: return emptyList()
    val tasker = shell.tasker
    val open = MenuItem.Entry(stringResource(R.string.open_details)) { tasker.goOn(id) }
    if (!state.mayEdit(m.projectId)) return listOf(open)
    val rename = stringResource(R.string.rename)
    val save = stringResource(R.string.save)
    val done = doneInContainer(ws, m.projectId, Placement(milestoneId = id))
    val forever = stringResource(R.string.delete_forever)
    val foreverText = stringResource(R.string.delete_forever_task, titleOf(m.title))
    return listOf(
        open,
        MenuItem.Entry(stringResource(R.string.show_graph)) { shell.open(Layer.Graph(m.projectId, id)) },
        MenuItem.Entry(rename) { shell.prompt = Prompt(rename, m.title, action = save) { tasker.patch("milestone", id, mapOf("title" to JsonPrimitive(it))) } },
        MenuItem.Entry(stringResource(R.string.new_task_inside)) { shell.scope.attempt(shell) { tasker.goOn(tasker.addTask("", Place(m.projectId, milestoneId = id))) } },
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.status), sub = { milestoneStatusMenu(shell, m) }),
        MenuItem.Entry(stringResource(R.string.move_up), enabled = tasker.canMoveBy(id, -1)) { tasker.moveBy(id, -1) },
        MenuItem.Entry(stringResource(R.string.move_down), enabled = tasker.canMoveBy(id, 1)) { tasker.moveBy(id, 1) },
        MenuItem.Entry(stringResource(R.string.release), sub = { releasePick(shell, ws, m) }),
        MenuItem.Entry(stringResource(R.string.move_to_project), sub = { projectsMenu(ws, state::mayEdit, m.projectId) { tasker.patch("milestone", id, mapOf("projectId" to JsonPrimitive(it))) } }),
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.archive_finished), enabled = done.isNotEmpty()) { archiveAll(shell, done) },
        MenuItem.Entry(stringResource(R.string.to_task)) { tasker.toTask(id) },
        MenuItem.Entry(stringResource(R.string.archive_milestone)) { tasker.archive("milestone", id) },
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.to_trash), danger = true) { tasker.trash("milestone", id) },
        MenuItem.Entry(forever, danger = true) { shell.confirm = Confirm(forever, foreverText, forever) { tasker.destroy("milestone", id) } },
    )
}

private fun archiveAll(shell: Shell, tasks: List<Task>) {
    val before = shell.tasker.state.value.multi
    shell.tasker.setMulti(tasks.mapTo(HashSet()) { it.id })
    shell.tasker.bulk(Bulk.Archive)
    if (before.isNotEmpty()) shell.tasker.setMulti(before)
}

@Composable
fun groupMenu(shell: Shell, projectId: String, group: Group?): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val ws = state.ws ?: return emptyList()
    if (!state.mayEdit(projectId)) return emptyList()
    val tasker = shell.tasker
    val place = Placement(groupId = group?.id)
    val done = doneInContainer(ws, projectId, place)
    val rename = stringResource(R.string.rename)
    val save = stringResource(R.string.save)
    return buildList {
        add(MenuItem.Entry(stringResource(R.string.new_task_here)) { shell.scope.attempt(shell) { tasker.goOn(tasker.addTask("", Place(projectId, groupId = group?.id))) } })
        if (group != null) {
            add(MenuItem.Entry(rename) { shell.prompt = Prompt(rename, group.title, action = save) { tasker.patch("group", group.id, mapOf("title" to JsonPrimitive(it))) } })
            add(MenuItem.Entry(stringResource(R.string.move_up), enabled = tasker.canMoveBy(group.id, -1)) { tasker.moveBy(group.id, -1) })
            add(MenuItem.Entry(stringResource(R.string.move_down), enabled = tasker.canMoveBy(group.id, 1)) { tasker.moveBy(group.id, 1) })
        }
        add(MenuItem.Entry(stringResource(R.string.archive_finished), enabled = done.isNotEmpty()) { archiveAll(shell, done) })
        add(MenuItem.Line)
        add(newGroupEntry(shell, projectId))
        if (group != null) add(MenuItem.Entry(stringResource(R.string.delete_group), danger = true) { tasker.trash("group", group.id) })
    }
}

@Composable
fun newGroupEntry(shell: Shell, projectId: String): MenuItem {
    val title = stringResource(R.string.new_group)
    val create = stringResource(R.string.create)
    return MenuItem.Entry(title) { shell.prompt = Prompt(title, action = create) { name ->
        shell.scope.attempt(shell) { shell.tasker.create("group", buildJsonObject { put("projectId", JsonPrimitive(projectId)); put("title", JsonPrimitive(name)) }) }
    } }
}
