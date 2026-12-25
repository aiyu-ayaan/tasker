package com.aiyu.tasker.plan

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.editor.DescriptionField
import com.aiyu.tasker.editor.rememberEditorServices
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/** What the desktop shows beside the list: a task, milestone or release with everything about it. */
@Composable
fun ItemScreen(state: TaskerState, id: String, beside: Boolean, onBack: (() -> Unit)?) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    // An archived task or milestone comes with the archive.
    val item: Item? = ws.item(id) ?: ws.archivedTask(id) ?: state.archive?.let { a -> a.tasks.find { it.id == id } ?: a.milestones.find { it.id == id } }
    val release = ws.release(id)
    val menuTitle = titleOf(item?.title ?: release?.let(::releaseLabel).orEmpty())
    val copy = rememberCopy()
    // A section of the design book that can be changed gets its background image here too.
    val section = (item as? com.aiyu.tasker.engine.model.Task)?.takeIf { ws.isDoc(it) && ws.isActive(it) && state.mayEdit(it.projectId) }
    val backgrounds = rememberBackgroundEntries((item as? com.aiyu.tasker.engine.model.Task)?.projectId.orEmpty())
    val scroll = remember(id) { shell.scrolls.getOrPut(id) { ScrollState(0) } }
    val side = if (isCompact()) 16.dp else 24.dp
    Scaffold(
        // Without [onBack] it is a part of the design book, where its row already has the same key.
        Modifier.fillMaxSize().then(if (onBack == null) Modifier else Modifier.sharedSurface(if (item is Task) "task-$id" else "item-$id")),
        containerColor = if (beside) MaterialTheme.colorScheme.surfaceContainerLow else MaterialTheme.colorScheme.surface,
        contentWindowInsets = runsToTheEdge(),
        topBar = {
            TopAppBar(
                title = {
                    if (item != null) TextButton({ copy("$${item.ref}") }, enabled = item.ref != 0) { Text(refText(item.ref)) }
                    else Text(stringResource(R.string.release))
                },
                navigationIcon = {
                    if (onBack != null) Row {
                        if (beside && state.sideBefore()) PreviousButton()
                        IconButton(onBack) { Icon(if (beside) Icons.Rounded.Close else Icons.AutoMirrored.Rounded.ArrowBack, stringResource(if (beside) R.string.close else R.string.back)) }
                    }
                },
                actions = {
                    PeopleHere(state)
                    if (item != null) IconButton({ shell.open(Layer.Graph(item.projectId, id)) }) { Icon(Icons.Rounded.AccountTree, stringResource(R.string.show_graph)) }
                    IconButton({ shell.menu(menuTitle) { when { item is Task -> section?.let { backgrounds(it) + MenuItem.Line }.orEmpty() + taskMenu(shell, id); item is Milestone -> milestoneMenu(shell, id); else -> releaseMenu(shell, id) } } }) { Icon(Icons.Rounded.MoreVert, stringResource(R.string.more)) }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
            )
        },
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding().verticalScroll(scroll).navigationBarsPadding().padding(horizontal = side).padding(bottom = 48.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally,
        ) {
            Column(Modifier.widthIn(max = 720.dp), Arrangement.spacedBy(12.dp)) {
                when {
                    item is Task -> BehindSection(item.coverImageId.takeIf { ws.isDoc(item) }) { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { TaskBody(state, ws, item) } }
                    item is Milestone -> MilestoneBody(state, ws, item)
                    release != null -> ReleaseBody(state, ws, release)
                    else -> EmptyState(Icons.Rounded.SearchOff, stringResource(R.string.item_gone))
                }
            }
        }
    }
}

@Composable
private fun TaskBody(state: TaskerState, ws: Workspace, task: Task) {
    val shell = LocalShell.current
    val t = shell.tasker
    val may = state.mayEdit(task.projectId) && ws.isActive(task)
    val doc = ws.isDoc(task)
    fun set(vararg c: Pair<String, kotlinx.serialization.json.JsonElement>) = t.patch("task", task.id, mapOf(*c))
    // The own picture of a section lies behind it instead.
    if (!doc || task.coverImageId == null) CoverPicture(ws, task)
    Crumbs(ws, task)
    ArchiveBanner(state, "task", task)
    TitleField(task.title, stringResource(R.string.untitled), may, task.id, startEmpty = true) { set("title" to JsonPrimitive(it)) }
    if (doc) SectionExtras(state, ws, task, may)
    if (!doc) {
        val refused = if (task.isDone()) null else doneRefusal(ws, task)
        StatusRow(task.status, SetStatus.entries, may, { it != SetStatus.Done || refused == null }) { set("status" to JsonPrimitive(it.name.lowercase())) }
        refusal(refused)?.let { Small(it) }
        val why = implicitWhy(task, implicitStatus(ws, task))
        if (why != null) Hint(when (why) {
            is ImplicitWhy.QuestionsOpen -> pluralStringResource(R.plurals.questions_open, why.count, why.count)
            is ImplicitWhy.Blocked -> stringResource(R.string.refused_blocked, why.reason)
            ImplicitWhy.SubtaskBlocked -> stringResource(R.string.sub_blocked)
            ImplicitWhy.SubtaskUnclear -> stringResource(R.string.sub_unclear)
            ImplicitWhy.SubtaskOpen -> stringResource(R.string.sub_open)
        })
        if (ws.countedKids(task.id).isNotEmpty() || checklist(task.desc).total > 0) Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Segments(ws, task, Modifier.weight(1f).height(6.dp)); Small("${progressPct(ws, task)} %")
        }
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        val prio = stringResource(R.string.priority)
        val markLabel = stringResource(R.string.mark)
        val labels = stringResource(R.string.labels)
        val design = stringResource(R.string.view_design)
        if (!doc) AssistChip({ shell.menu(prio) { prioMenu(shell, t.state.value.ws?.task(task.id) ?: task) } }, { Text(if (task.prio == 0) prio else stringResource(prioLabel(task.prio))) }, enabled = may, leadingIcon = { PrioMark(task.prio) })
        val mark = ws.mark(task.markId)
        AssistChip({ shell.menu(markLabel) { markMenu(shell, ws, task.projectId, task.markId) { set("markId" to js(it?.id)) } } }, { Text(mark?.let { "${it.emoji} ${it.name}" } ?: markLabel) }, enabled = may)
        if (!doc) {
            val secs = remember(ws) { numberedSections(ws, task.projectId) }
            val cur = secs.find { it.task.id == task.sectionId }
            if (secs.isNotEmpty()) AssistChip({
                shell.menu(design) {
                    listOf(MenuItem.Filter(stringResource(R.string.search)), MenuItem.Entry(stringResource(R.string.none), check = cur == null) { set("sectionId" to JsonNull) }) +
                        secs.map { s -> MenuItem.Entry("§${s.num} ${titleOf(s.task.title)}", check = s == cur) { set("sectionId" to js(s.task.id)) } }
                }
            }, { Text(cur?.let { "§${it.num} ${titleOf(it.task.title)}" } ?: design, maxLines = 1, overflow = TextOverflow.Ellipsis) }, enabled = may)
            if (cur != null) IconButton({ t.step { t.setView(View.Design); t.select(cur.task.id) } }) { Icon(Icons.Rounded.OpenInNew, stringResource(R.string.open_in_design)) }
        }
        val tags = effectiveTags(ws, task)
        for (g in tags.own) Tag(g)
        for (g in tags.extra) Tag(g.tag, faded = true)
        if (may) TextButton({ shell.menu(labels) { val now = t.state.collectAsState().value.ws?.task(task.id) ?: task; tagMenu(ws, task.projectId, now.tags) { g, on -> set("tags" to js(if (on) (now.tags + g).distinct() else now.tags - g)) } } }) { Icon(Icons.Rounded.Add, null, Modifier.size(18.dp)); Text(labels) }
    }
    Description(state, "task", task, may)
    PagesOf(ws, task)
    if (doc) SectionWork(state, ws, task, may)
    if (!doc) {
        ChangelogLine(task, may)
        Dependencies(state, ws, task, may)
    }
    Subtasks(state, ws, task, may)
    if (!doc) Godot(state, task, may)
}

@Composable
private fun MilestoneBody(state: TaskerState, ws: Workspace, m: Milestone) {
    val shell = LocalShell.current
    val t = shell.tasker
    val may = state.mayEdit(m.projectId) && !m.isArchived()
    val stats = remember(ws, m) { milestoneStats(ws, m) }
    val line = remember(ws, m, state.settings.velocity) { schedule(ws, state.settings.velocity).byId[m.id] }
    val release = ws.releaseOf(m)
    Small("${ws.project(m.projectId)?.name.orEmpty()} / ${stringResource(R.string.milestone)}")
    ArchiveBanner(state, "milestone", m)
    TitleField(m.title, stringResource(R.string.new_milestone), may, m.id) { t.patch("milestone", m.id, mapOf("title" to JsonPrimitive(it))) }
    StatusRow(m.status, listOf(SetStatus.Open, SetStatus.Progress, SetStatus.Done), may) { t.setMilestoneStatus(m.id, it) }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { Segments(ws, m, Modifier.weight(1f).height(6.dp)); Small("${stats.done}/${stats.total}") }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        val label = stringResource(R.string.release)
        AssistChip({ shell.menu(label) { releasePick(shell, t.state.value.ws ?: ws, m) } }, { Text(release?.let(::releaseLabel) ?: label) }, enabled = may, leadingIcon = { Icon(Icons.Rounded.RocketLaunch, null, Modifier.size(18.dp)) })
        DateChip(stringResource(R.string.starts), m.startDate, may) { t.patch("milestone", m.id, mapOf("startDate" to js(it))) }
        DateChip(stringResource(R.string.ends), m.endDate, may) { t.patch("milestone", m.id, mapOf("endDate" to js(it))) }
    }
    Small(when {
        stats.isDone -> stringResource(R.string.status_done)
        line != null && stats.open > 0 -> stringResource(if (line.late) R.string.forecast_late else R.string.forecast, dateOf(dateFromWeeks(line.forecastEnd).toString()))
        stats.open > 0 -> stringResource(R.string.weeks_left, stats.open.toFloat() / maxOf(1, state.settings.velocity))
        else -> stringResource(R.string.not_estimated)
    }, color = if (line?.late == true) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
    if (m.endChanges.isNotEmpty()) Small(pluralStringResource(R.plurals.end_moved, m.endChanges.size, m.endChanges.size))
    Description(state, "milestone", m, may)
    PagesOf(ws, m)
    Burnup(state, ws, m)
    SectionTitle(stringResource(R.string.tasks), count = stats.count.toString()) {
        if (may) TextButton({ shell.scope.attempt(shell) { t.goOn(t.addTask("", Place(m.projectId, milestoneId = m.id))) } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.new_task)) }
    }
    Column { for (k in if (m.isArchived()) ws.msAllRoots(m) else ws.msRoots(m)) TreeRow(state, ws, k, 0) }
    Dependencies(state, ws, m, may)
}

/* ------------------------------------------------------------------ Parts */

/** Connected buttons: the round one is the one that is set. */
@Composable
internal fun StatusRow(status: SetStatus, all: List<SetStatus>, enabled: Boolean, may: (SetStatus) -> Boolean = { true }, set: (SetStatus) -> Unit) =
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
        all.forEachIndexed { i, s ->
            ToggleButton(
                status == s, { if (status != s) set(s) }, enabled = enabled && (may(s) || status == s),
                shapes = when (i) { 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes(); all.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes(); else -> ButtonGroupDefaults.connectedMiddleButtonShapes() },
            ) { Text(stringResource(s.label), maxLines = 1) }
        }
    }

@Composable
internal fun Hint(text: String) = Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.tertiaryContainer) { Text(text, Modifier.fillMaxWidth().padding(12.dp), style = MaterialTheme.typography.bodyMedium) }

@Composable
private fun CoverPicture(ws: Workspace, task: Task) {
    val shell = LocalShell.current
    val cover = remember(ws, task) { effectiveCover(ws, task) } ?: return
    val url = shell.tasker.imageUrl(cover.imageId)
    val title = titleOf(task.title)
    AsyncImage(url, null, Modifier.fillMaxWidth().aspectRatio(16f / 7).clip(MaterialTheme.shapes.large).sharedPicture("pic-$url").clickable { shell.open(Layer.Viewer(listOf(Picture(url, title, "pic-$url", cover.imageId)), 0)) }, contentScale = ContentScale.Crop)
}

@Composable
private fun Crumbs(ws: Workspace, task: Task) {
    val shell = LocalShell.current
    val p = ws.project(task.projectId)
    @Composable fun step(text: String, id: String? = null) { Small("/"); Small(text, if (id != null) Modifier.clip(MaterialTheme.shapes.small).clickable { shell.tasker.goOn(id) }.padding(horizontal = 4.dp, vertical = 8.dp) else Modifier) }
    Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        if (p != null) { ProjectMark(p); Small(p.name) }
        when (val place = placeLabel(ws, task)) {
            PlaceLabel.Documentation -> step(stringResource(R.string.view_design))
            PlaceLabel.Unsorted -> step(stringResource(R.string.unsorted))
            is PlaceLabel.InGroup -> step(titleOf(place.group.title))
            is PlaceLabel.InMilestone -> step(titleOf(place.milestone.title), place.milestone.id)
        }
        for (a in ws.ancestors(task)) step(titleOf(a.title), a.id)
    }
}

@Composable
private fun ArchiveBanner(state: TaskerState, kind: String, x: Item) {
    val shell = LocalShell.current
    val at = x.archivedAt ?: return
    Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.archived_on, dateOf(at)), Modifier.weight(1f))
            if (state.mayEdit(x.projectId)) TextButton({ shell.tasker.unarchive(kind, x.id) }) { Text(stringResource(R.string.restore)) }
        }
    }
}

@Composable
internal fun Description(state: TaskerState, kind: String, x: Item, may: Boolean) = Writing(kind, x.id, x.desc, x.projectId, may)

@Composable
internal fun Writing(kind: String, id: String, text: String, projectId: String, may: Boolean) {
    val shell = LocalShell.current
    val services = rememberEditorServices(projectId, id)
    // What is archived stays as it is.
    val state by shell.tasker.state.collectAsState()
    val live = state.boot?.live == true && (state.ws?.item(id) != null || state.ws?.release(id) != null)
    DescriptionField(id, text, live, services, !may, stringResource(R.string.describe), Modifier.fillMaxWidth()) { base, new -> shell.tasker.saveText(kind, id, base, new) }
}

@Composable
private fun PagesOf(ws: Workspace, x: Item) {
    val shell = LocalShell.current
    val pages = ws.pagesByRef[x.ref].orEmpty()
    if (pages.isEmpty()) return
    SectionTitle(stringResource(R.string.pages), count = pages.size.toString())
    for (n in pages) Line(n.icon.ifEmpty { "📄" }, n.title.ifBlank { stringResource(R.string.untitled_page) }) { shell.tasker.reveal(n.id) }
}

@Composable
private fun Line(lead: String, text: String, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).clickable(onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) { Text(lead); Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis) }

@Composable
private fun ChangelogLine(task: Task, may: Boolean) {
    val t = LocalShell.current.tasker
    Column {
        SectionTitle(stringResource(R.string.changelog)) {
            FilterChip(task.changelogSkip, { t.patch("task", task.id, mapOf("changelogSkip" to JsonPrimitive(!task.changelogSkip))) }, { Text(stringResource(R.string.technical)) }, enabled = may)
        }
        TitleField(task.changelog, stringResource(if (task.changelogSkip) R.string.no_entry else R.string.entry_undecided), may, "cl-${task.id}", style = MaterialTheme.typography.bodyLarge) {
            t.patch("task", task.id, buildMap { put("changelog", JsonPrimitive(it)); if (it.isNotEmpty() && task.changelogSkip) put("changelogSkip", JsonPrimitive(false)) })
        }
    }
}

@Composable
private fun Dependencies(state: TaskerState, ws: Workspace, x: Item, may: Boolean) {
    val shell = LocalShell.current
    val needs = x.deps.mapNotNull(ws::item)
    val blocks = remember(ws, x) { (ws.tasks + ws.milestones).filter { x.id in it.deps } }
    val via = if (x is Task) remember(ws, x) { inheritedBlock(ws, x).deps } else emptyList()
    val add = stringResource(R.string.add_dependency)
    SectionTitle(stringResource(R.string.waits_for), count = needs.size.takeIf { it > 0 }?.toString()) {
        if (may) TextButton({ shell.menu(add) { needMenu(shell, ws, x) } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.add)) }
    }
    Column {
        for (n in needs) ItemLine(ws, n) { if (may) IconButton({ shell.tasker.removeDependency(x.id, n.id) }) { Icon(Icons.Rounded.LinkOff, stringResource(R.string.remove_dependency, titleOf(n.title))) } }
        for (v in via) ItemLine(ws, v.blocker) { Small(stringResource(R.string.via, titleOf(v.via.title))) }
        if (blocks.isNotEmpty()) { SectionTitle(stringResource(R.string.holds_up), count = blocks.size.toString()); for (b in blocks) ItemLine(ws, b) {} }
    }
}

@Composable
private fun needMenu(shell: Shell, ws: Workspace, x: Item): List<MenuItem> = listOf(MenuItem.Filter(stringResource(R.string.search))) +
    (ws.milestones.filter { it.projectId == x.projectId && !it.isArchived() } + ws.tasks.filter { it.projectId == x.projectId && ws.isActive(it) && !ws.isDoc(it) && !it.isDone() })
        .filter { it.id != x.id && it.id !in x.deps && !dependsOn(ws, it, x.id) }
        .map { n -> MenuItem.Entry("${refText(n.ref)} ${titleOf(n.title)}", { StatusMark(ownStatus(n)) }) { shell.tasker.addDependency(x.id, n.id) } }

@Composable
internal fun ItemLine(ws: Workspace, x: Item, end: @Composable RowScope.() -> Unit) {
    val shell = LocalShell.current
    Row(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).clickable { shell.tasker.goOn(x.id) }.heightIn(min = 48.dp).padding(start = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        StatusMark(if (x is Task) shownStatus(ws, x) else ownStatus(x))
        Text(titleOf(x.title), Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
        end()
    }
}

/** The whole tree from its root, so one sees where the task sits; without subtasks only the button. */
@Composable
private fun Subtasks(state: TaskerState, ws: Workspace, task: Task, may: Boolean) {
    val shell = LocalShell.current
    val root = ws.root(task)
    SectionTitle(stringResource(if (ws.isDoc(task)) R.string.subsections else R.string.subtasks), count = ws.countedKids(task.id).size.takeIf { it > 0 }?.toString()) {
        if (may) TextButton({ shell.scope.attempt(shell) { shell.tasker.goOn(shell.tasker.addTask("", Place(task.projectId, parentId = task.id))) } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.add)) }
    }
    if (root.id != task.id || ws.kids(root.id).isNotEmpty()) Column { TreeRow(state, ws, root, 0, task.id) }
}

@Composable
internal fun TreeRow(state: TaskerState, ws: Workspace, t: Task, depth: Int, at: String? = null) {
    val shell = LocalShell.current
    var closed by remember(t.id) { mutableStateOf(at == null) }
    val kids = ws.kids(t.id)
    Column {
        // Its row in the list already carries the surface that grows; here it would be there twice.
        CompositionLocalProvider(LocalShared provides null) {
            TaskRow(ws, t, depth = depth, picked = t.id == at, canEdit = state.mayEdit(t.projectId), fold = if (kids.isEmpty()) null else ({ FoldButton(closed, t.title) { closed = it } }), onMenu = { shell.menu(t.title) { taskMenu(shell, t.id) } }) { shell.tasker.goOn(t.id) }
        }
        if (!closed) for (k in kids) TreeRow(state, ws, k, depth + 1, at)
    }
}

@Composable
private fun Godot(state: TaskerState, task: Task, may: Boolean) {
    val shell = LocalShell.current
    val editor = state.boot?.addons?.find { it.projectId == task.projectId }
    val run = state.refines[task.id]
    if (editor == null && run == null) return
    var text by remember(task.id) { shell.draft(task.id, "refine", "") }
    val busy = run != null && run.first in setOf("sent", "accepted", "working")
    val dictate = rememberDictation { text = listOf(text, it).filter(String::isNotBlank).joinToString(" ") }
    SectionTitle(stringResource(R.string.refine_godot))
    if (editor != null) OutlinedTextField(
        text, { text = it }, Modifier.fillMaxWidth(), enabled = may && !busy, placeholder = { Text(stringResource(R.string.refine_hint)) }, shape = MaterialTheme.shapes.medium,
        leadingIcon = dictate?.let { d -> { IconButton(d) { Icon(Icons.Rounded.Mic, stringResource(R.string.dictate)) } } },
        trailingIcon = { if (busy) LoadingIndicator(Modifier.size(32.dp)) else IconButton({ shell.tasker.refineInGodot(task.id, text.trim().ifEmpty { null }); text = "" }) { Icon(Icons.Rounded.AutoAwesome, stringResource(R.string.send_to, editor.name)) } },
    )
    if (run != null) Small(listOfNotNull(stringResource(when (run.first) { "sent" -> R.string.g_sent; "accepted" -> R.string.g_accepted; "working" -> R.string.g_working; "done" -> R.string.g_done; else -> R.string.g_failed }), run.second).joinToString(": "))
}

@Composable
internal fun DateChip(label: String, value: String?, enabled: Boolean, set: (String?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    InputChip(value != null, { open = true }, { Text(value?.let { "$label ${dateOf(it)}" } ?: label) }, enabled = enabled, leadingIcon = { Icon(Icons.Rounded.Event, null, Modifier.size(18.dp)) })
    if (open) {
        val day = rememberDatePickerState(value?.let { java.time.LocalDate.parse(it.take(10)).toEpochDay() * 86_400_000 })
        DatePickerDialog({ open = false }, {
            TextButton({ open = false; day.selectedDateMillis?.let { set(java.time.LocalDate.ofEpochDay(it / 86_400_000).toString()) } }) { Text(stringResource(R.string.apply)) }
        }, dismissButton = { if (value != null) TextButton({ open = false; set(null) }) { Text(stringResource(R.string.no_date)) } else TextButton({ open = false }) { Text(stringResource(R.string.cancel)) } }) { DatePicker(day) }
    }
}
