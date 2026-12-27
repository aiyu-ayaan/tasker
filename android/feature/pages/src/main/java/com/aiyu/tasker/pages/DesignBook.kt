package com.aiyu.tasker.pages

import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.background
import android.content.Intent
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.editor.*
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.engine.text.withCurrentTitles
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import kotlinx.serialization.json.*

private enum class Part(val label: Int) { Outline(R.string.dbook_outline), Read(R.string.dbook_read), Overview(R.string.view_overview), Log(R.string.dbook_log) }

private val Chapter.title get() = when (this) {
    Chapter.Vision -> R.string.ch_vision; Chapter.GameFeel -> R.string.ch_feel; Chapter.CoreLoop -> R.string.ch_loop; Chapter.Mechanics -> R.string.ch_mechanics
    Chapter.Content -> R.string.ch_content; Chapter.World -> R.string.ch_world; Chapter.Ui -> R.string.ch_ui; Chapter.Scope -> R.string.ch_scope; Chapter.Unknown -> R.string.ch_unknown; Chapter.New -> R.string.ch_new
}

/**
 * What the game is to become: sections with a maturity, pillars, glossary and catalogs.
 * From 840 dp of its own width the contents stand on the left and [section] shows the chosen one beside them.
 */
@Composable
fun DesignBook(state: TaskerState, padding: PaddingValues, section: @Composable (String) -> Unit) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    val boot = state.boot ?: return
    if (state.scope == TaskerState.ALL) return LazyColumn(Modifier.atMost(480.dp), contentPadding = padding) {
        item { EmptyState(Icons.Rounded.AutoStories, stringResource(R.string.dbook_one_project), stringResource(R.string.tree_one_project_hint)) }
        items(ws.projects) { p -> ListItem({ Text(p.name) }, Modifier.padding(horizontal = 12.dp).clip(MaterialTheme.shapes.medium).combinedClickable { shell.tasker.setScope(p.id) }, leadingContent = { ProjectMark(p) }) }
    }
    val book = remember(ws, boot, state.scope) { buildBook(ws, boot, state.scope) }
    val may = state.mayEdit(state.scope)
    var part by rememberSaveable { mutableStateOf(Part.Outline) }
    var filter by rememberSaveable { mutableStateOf(TocFilter.All) }
    val list = rememberLazyListState()
    var chosen by rememberSaveable(state.scope) { mutableStateOf<String?>(null) }
    state.selected?.takeIf { id -> book.sections.any { it.id == id } }?.let { chosen = it }
    BoxWithConstraints {
    // The whole book as one text has no contents to stand beside it.
    val two = maxWidth >= 840.dp && part != Part.Read && book.sections.isNotEmpty()
    val shown = if (!two) null else chosen?.takeIf { id -> book.sections.any { it.id == id } } ?: book.sections.first().id
    val side = if (part == Part.Read) ((maxWidth - 720.dp) / 2).coerceAtLeast(12.dp) else 12.dp
    val backgrounds = rememberBackgroundEntries(book.projectId)
    Row {
    LazyColumn((if (two) Modifier.width(320.dp) else Modifier.weight(1f)).fillMaxHeight(), list, PaddingValues(start = side, end = side, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom())) {
        item("parts") {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 8.dp), Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
                Part.entries.forEachIndexed { i, p ->
                    ToggleButton(part == p, { part = p }, shapes = when (i) { 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes(); Part.entries.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes(); else -> ButtonGroupDefaults.connectedMiddleButtonShapes() }) { Text(stringResource(p.label)) }
                }
            }
        }
        when (part) {
            Part.Outline -> outlinePart(shell, state, book, may, filter, shown, backgrounds) { filter = it }
            Part.Read -> readPart(shell, book, state)
            Part.Overview -> overviewPart(shell, ws, book, state.multi, may)
            Part.Log -> logPart(shell, book)
        }
    }
    if (shown != null) {
        val top = PaddingValues(top = padding.calculateTopPadding())
        Box(Modifier.weight(1f).padding(top).consumeWindowInsets(top)) { key(shown) { section(shown) } }
    }
    }
    }
}

/** [shown]: the section whose page stands beside the contents. */
private fun LazyListScope.outlinePart(shell: Shell, state: TaskerState, book: Book, may: Boolean, filter: TocFilter, shown: String?, backgrounds: (Task) -> List<MenuItem>, setFilter: (TocFilter) -> Unit) {
    val t = shell.tasker
    item("pillars") { Pillars(book, may) }
    if (book.sections.isEmpty() && may) item("start") { Templates(book.projectId) }
    if (book.sections.isNotEmpty()) item("filter") {
        Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
            for (f in TocFilter.entries) FilterChip(f == filter, { setFilter(f) }, { Text(stringResource(when (f) { TocFilter.All -> R.string.toc_all; TocFilter.OpenQuestions -> R.string.open_questions; TocFilter.NotSettled -> R.string.toc_not_settled; TocFilter.WithoutTask -> R.string.toc_no_task })) })
        }
    }
    items(book.sections.filter { matchesFilter(filter, it) }, { it.id }) { s ->
        Row(
            Modifier.animateItem(placementSpec = moves()).fillMaxWidth().then(if (shown != null) Modifier.semantics { selected = s.id == shown } else Modifier.sharedSurface("task-${s.id}")).clip(MaterialTheme.shapes.medium).background(if (s.id == shown || isBeside(state.selected, s.id)) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent).rightClick({ shell.menu(s.task.title) { if (may) sectionMenu(shell, book, s, backgrounds) else taskMenu(shell, s.id) } }).combinedClickable(onLongClick = { shell.menu(s.task.title) { if (may) sectionMenu(shell, book, s, backgrounds) else taskMenu(shell, s.id) } }) { t.select(s.id) }
                .heightIn(min = 52.dp).padding(start = 12.dp + 20.dp * (s.level - 1), end = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Dot(maturityColor(s.maturity)); Small(s.num)
            Text(titleOf(s.task.title), Modifier.weight(1f), style = if (s.level == 1) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (s.openQuestions > 0) Badge { Text("?${s.openQuestions}") }
            if (s.tasks.isNotEmpty()) Small("${s.done}/${s.tasks.size}")
        }
    }
    if (may) item("add") { TextButton({ shell.scope.attempt(shell) { t.select(t.addTask("", Place(book.projectId, doc = true))) } }) { Icon(Icons.Rounded.Add, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.ch_new)) } }
    item("glossary") { Glossary(book, may) }
    item("catalogs") { Catalogs(book, may) }
}

@Composable
private fun sectionMenu(shell: Shell, book: Book, s: SectionInfo, backgrounds: (Task) -> List<MenuItem>): List<MenuItem> {
    val rows = book.rows
    val t = shell.tasker
    fun go(m: Moved?) { m?.let { t.setOutline(book.projectId, it.rows.map { r -> r.id to r.level }) } }
    return listOf(
        MenuItem.Entry(stringResource(R.string.move_up), enabled = DesignOutline.step(rows, s.id, -1) != null) { go(DesignOutline.step(rows, s.id, -1)) },
        MenuItem.Entry(stringResource(R.string.move_down), enabled = DesignOutline.step(rows, s.id, 1) != null) { go(DesignOutline.step(rows, s.id, 1)) },
        MenuItem.Entry(stringResource(R.string.section_in), enabled = DesignOutline.indentBlocked(rows, s.id) == null) { go(DesignOutline.indent(rows, s.id)) },
        MenuItem.Entry(stringResource(R.string.section_out), enabled = s.level > 1) { go(DesignOutline.outdent(rows, s.id)) },
        MenuItem.Entry(stringResource(R.string.maturity), sub = { Maturity.entries.map { m -> MenuItem.Entry(stringResource(m.label), { Dot(maturityColor(m)) }, s.maturity == m) { t.patch("task", s.id, mapOf("maturity" to JsonPrimitive(m.key))) } } }),
        MenuItem.Line,
    ) + backgrounds(s.task) + MenuItem.Line + taskMenu(shell, s.id)
}

@Composable
private fun Templates(projectId: String) {
    val shell = LocalShell.current
    val res = LocalResources.current
    Column(Modifier.padding(vertical = 12.dp), Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.dbook_start), Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.titleMedium)
        for ((tpl, name, hint) in listOf(Triple(Template.Gdd, R.string.tpl_gdd, R.string.tpl_gdd_hint), Triple(Template.Pitch, R.string.tpl_pitch, R.string.tpl_pitch_hint), Triple(Template.Empty, R.string.tpl_empty, R.string.tpl_empty_hint)))
            Surface({
                shell.scope.attempt(shell) {
                    var parent: String? = null
                    for (c in tpl.chapters) { val id = shell.tasker.addTask(res.getString(c.title), Place(projectId, parentId = parent.takeIf { c.level > 1 }, doc = c.level == 1)); if (c.level == 1) parent = id }
                }
            }, Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.secondaryContainer) {
                Column(Modifier.padding(16.dp)) { Text(stringResource(name), style = MaterialTheme.typography.titleMedium); Text(stringResource(hint), style = MaterialTheme.typography.bodyMedium) }
            }
    }
}

@Composable
private fun Pillars(book: Book, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    SectionTitle(stringResource(R.string.pillars), Modifier.padding(horizontal = 12.dp)) {
        if (may && book.pillars.size < 5) TextButton({ shell.scope.attempt(shell) { t.create("pillar", fields("projectId" to js(book.projectId), "name" to js(""))) } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.add)) }
    }
    if (book.pillars.isEmpty()) return Text(stringResource(R.string.pillars_hint), Modifier.padding(horizontal = 12.dp), MaterialTheme.colorScheme.onSurfaceVariant)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        book.pillars.forEachIndexed { i, p ->
            key(p.id) {
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    Row(Modifier.padding(start = 16.dp, top = 12.dp, bottom = 12.dp), Arrangement.spacedBy(12.dp)) {
                        Dot(hexColor(pillarColor(i)), Modifier.padding(top = 6.dp), 14.dp)
                        Column(Modifier.weight(1f)) {
                            TitleField(p.name, stringResource(R.string.pillar_name), may, "n${p.id}", style = MaterialTheme.typography.titleMedium) { t.patch("pillar", p.id, mapOf("name" to JsonPrimitive(it))) }
                            TitleField(p.desc, stringResource(R.string.pillar_desc), may, "d${p.id}", style = MaterialTheme.typography.bodyMedium) { t.patch("pillar", p.id, mapOf("desc" to JsonPrimitive(it))) }
                        }
                        if (may) IconButton({ t.trash("pillar", p.id) }) { Icon(Icons.Rounded.Close, stringResource(R.string.remove_pillar, p.name)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Glossary(book: Book, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    val texts = remember(book) { book.sections.map { it.task.desc } }
    SectionTitle(stringResource(R.string.glossary), Modifier.padding(horizontal = 12.dp).padding(top = 16.dp), book.terms.size.takeIf { it > 0 }?.toString()) {
        if (may) TextButton({ shell.scope.attempt(shell) { t.create("term", fields("projectId" to js(book.projectId), "term" to js(""))) } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.add)) }
    }
    Column(Modifier.padding(horizontal = 12.dp), Arrangement.spacedBy(12.dp)) {
        for (x in book.terms.sortedBy { it.term.lowercase() }) key(x.id) {
            Row {
                Column(Modifier.weight(1f)) {
                    TitleField(x.term, stringResource(R.string.term), may, "t${x.id}", style = MaterialTheme.typography.titleSmall, single = true) { t.patch("term", x.id, mapOf("term" to JsonPrimitive(it))) }
                    TitleField(x.desc, stringResource(R.string.term_desc), may, "x${x.id}", style = MaterialTheme.typography.bodyMedium) { t.patch("term", x.id, mapOf("desc" to JsonPrimitive(it))) }
                    Small(stringResource(R.string.in_text, termCount(x.term, texts)))
                }
                if (may) IconButton({ t.trash("term", x.id) }) { Icon(Icons.Rounded.Close, stringResource(R.string.remove_term, x.term)) }
            }
        }
    }
}

@Composable
private fun Catalogs(book: Book, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    val new = stringResource(R.string.new_catalog); val create = stringResource(R.string.create)
    val columns = newCatalogColumns()
    SectionTitle(stringResource(R.string.catalogs), Modifier.padding(horizontal = 12.dp).padding(top = 16.dp)) {
        if (may) TextButton({ shell.prompt = Prompt(new, action = create) { name -> shell.scope.attempt(shell) { t.createCatalog(book.projectId, name, columns) } } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.add)) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { for (c in book.catalogs) key(c.id) { CatalogBox(c, may) } }
}

/** The whole book as one text, to read and to pass on. */
private fun LazyListScope.readPart(shell: Shell, book: Book, state: TaskerState) {
    item("export") {
        val context = LocalContext.current
        val name = state.ws?.project(book.projectId)?.name.orEmpty()
        var settled by remember { mutableStateOf(false) }
        FlowRow(Modifier.padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            FilterChip(settled, { settled = !settled }, { Text(stringResource(R.string.only_settled)) })
            TextButton({
                val text = "# $name\n\n" + book.sections.filter { !settled || it.maturity == Maturity.Settled }.joinToString("\n\n") { "#".repeat(it.level + 1) + " ${it.num} ${it.task.title}\n\n${withCurrentTitles(it.task.desc) { id -> state.pages.find { n -> n.id == id }?.title }}".trimEnd() }
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/markdown").putExtra(Intent.EXTRA_SUBJECT, name).putExtra(Intent.EXTRA_TEXT, text), null))
            }) { Icon(Icons.Rounded.Share, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.export_markdown)) }
            val screen = LocalContext.current
            TextButton({ shell.scope.attempt(shell) { printBook(screen, shell, state, book, settled) } }) { Icon(Icons.Rounded.Print, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.print_pdf)) }
        }
    }
    items(book.sections, { "r-${it.id}" }) { s ->
        BehindSection(s.task.coverImageId) { Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(8.dp)) {
            Text("${s.num} ${titleOf(s.task.title)}", style = if (s.level == 1) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.titleLarge)
            if (s.task.desc.isNotBlank()) MarkdownField(s.task.desc, {}, rememberEditorServices(book.projectId, s.id), true, "", Modifier.fillMaxWidth())
        } }
    }
    if (book.sections.isEmpty()) item("none") { EmptyState(Icons.Rounded.AutoStories, stringResource(R.string.dbook_empty)) }
}

private fun LazyListScope.overviewPart(shell: Shell, ws: Workspace, book: Book, multi: Set<String>, may: Boolean) {
    item("sum") {
        Column(Modifier.padding(12.dp), Arrangement.spacedBy(12.dp)) {
            SegBar(Maturity.entries.asReversed().map { m -> maturityColor(m) to book.sections.count { it.maturity == m } }.filter { it.second > 0 }, Modifier.fillMaxWidth().height(12.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) { for (m in Maturity.entries) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { Dot(maturityColor(m)); Small("${stringResource(m.label)} ${book.sections.count { it.maturity == m }}") } }
            if (showFirstSteps(book.sections.size)) for ((step, done) in firstSteps(book)) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { StatusMark(if (done) Status.Done else Status.Open); Text(stringResource(when (step) { FirstStep.Pillars -> R.string.step_pillars; FirstStep.Outline -> R.string.step_outline; FirstStep.Terms -> R.string.step_terms; FirstStep.Settle -> R.string.step_settle })) }
        }
    }
    val warned = book.sections.mapNotNull { s -> overviewWarning(s)?.let { s to it } }
    items(warned, { "w-${it.first.id}" }) { (s, w) -> Go("${s.num} ${s.task.title}", stringResource(if (w == OverviewWarning.SettledNoTask) R.string.settled_no_task else R.string.settled_questions)) { shell.tasker.select(s.id) } }
    val lone = withoutPillar(book.sections, book.pillars.map { it.id }.toSet())
    if (book.pillars.isNotEmpty() && lone.isNotEmpty()) { item("lone") { SectionTitle(stringResource(R.string.no_pillar), Modifier.padding(horizontal = 12.dp), lone.size.toString()) }; items(lone, { "l-${it.id}" }) { s -> Go("${s.num} ${s.task.title}", null) { shell.tasker.select(s.id) } } }
    if (book.orphans.isNotEmpty() && book.sections.isNotEmpty()) {
        item("orphans") { SectionTitle(stringResource(R.string.orphans), Modifier.padding(horizontal = 12.dp), book.orphans.size.toString()) }
        items(book.orphans, { "o-${it.id}" }) { t ->
            val title = stringResource(R.string.assign_section)
            TaskRow(ws, t, multi = multi, canEdit = may, fold = if (!may) null else ({ TextButton({ shell.menu(title) { book.sections.map { s -> MenuItem.Entry("§${s.num} ${titleOf(s.task.title)}") { shell.tasker.patch("task", t.id, mapOf("sectionId" to js(s.id))) } } } }) { Text("§") } }), onMenu = { shell.menu(t.title) { taskMenu(shell, t.id) } }) { shell.tasker.select(t.id) }
        }
    }
}

private fun LazyListScope.logPart(shell: Shell, book: Book) {
    val questions = book.sections.flatMap { s -> openQuestions(s.task.desc).map { s to it } }
    val decided = book.sections.flatMap { s -> decisions(s.task.desc).map { s to it } }.sortedByDescending { decisionDay(it.second.date) }
    item("q") { SectionTitle(stringResource(R.string.open_questions), Modifier.padding(horizontal = 12.dp), questions.size.toString()) }
    items(questions) { (s, q) -> Go(q.text, "${s.num} ${s.task.title}") { shell.tasker.select(s.id) } }
    item("d") { SectionTitle(stringResource(R.string.decisions), Modifier.padding(horizontal = 12.dp), decided.size.toString()) }
    items(decided) { (s, d) -> Go(d.title, listOf(shortDay(d.date), "${s.num} ${s.task.title}", d.why).filter { it.isNotBlank() }.joinToString(", ")) { shell.tasker.select(s.id) } }
}

@Composable
private fun Go(title: String, sub: String?, onClick: () -> Unit) = ListItem({ Text(title) }, Modifier.clip(MaterialTheme.shapes.medium).combinedClickable(onClick = onClick), supportingContent = sub?.let { { Text(it) } }, colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent))
