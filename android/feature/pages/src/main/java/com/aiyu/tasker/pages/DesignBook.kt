package com.aiyu.tasker.pages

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

/** What the game is to become: sections with a maturity, pillars, glossary and catalogs. */
@Composable
fun DesignBook(state: TaskerState, padding: PaddingValues) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    val boot = state.boot ?: return
    if (state.scope == TaskerState.ALL) return LazyColumn(contentPadding = padding) {
        item { EmptyState(Icons.Rounded.AutoStories, stringResource(R.string.dbook_one_project), stringResource(R.string.tree_one_project_hint)) }
        items(ws.projects) { p -> ListItem({ Text(p.name) }, Modifier.padding(horizontal = 12.dp).clip(MaterialTheme.shapes.medium).combinedClickable { shell.tasker.setScope(p.id) }, leadingContent = { Dot(hexColor(p.color)) }) }
    }
    val book = remember(ws, boot, state.scope) { buildBook(ws, boot, state.scope) }
    val may = state.mayEdit(state.scope)
    var part by remember { mutableStateOf(Part.Outline) }
    var filter by remember { mutableStateOf(TocFilter.All) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + 104.dp)) {
        item("parts") {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 8.dp), Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
                Part.entries.forEachIndexed { i, p ->
                    ToggleButton(part == p, { part = p }, shapes = when (i) { 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes(); Part.entries.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes(); else -> ButtonGroupDefaults.connectedMiddleButtonShapes() }) { Text(stringResource(p.label)) }
                }
            }
        }
        when (part) {
            Part.Outline -> outlinePart(shell, state, book, may, filter) { filter = it }
            Part.Read -> readPart(book, state)
            Part.Overview -> overviewPart(shell, ws, book, state.multi, may)
            Part.Log -> logPart(shell, book)
        }
    }
}

private fun LazyListScope.outlinePart(shell: Shell, state: TaskerState, book: Book, may: Boolean, filter: TocFilter, setFilter: (TocFilter) -> Unit) {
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
            Modifier.animateItem().fillMaxWidth().sharedSurface("task-${s.id}").clip(MaterialTheme.shapes.medium).combinedClickable(onLongClick = { shell.menu(s.task.title) { if (may) sectionMenu(shell, book, s) else taskMenu(shell, s.id) } }) { t.select(s.id) }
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
private fun sectionMenu(shell: Shell, book: Book, s: SectionInfo): List<MenuItem> {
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
    ) + taskMenu(shell, s.id)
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
    val new = stringResource(R.string.new_catalog); val create = stringResource(R.string.create); val firstColumn = stringResource(R.string.mark_name)
    SectionTitle(stringResource(R.string.catalogs), Modifier.padding(horizontal = 12.dp).padding(top = 16.dp)) {
        if (may) TextButton({ shell.prompt = Prompt(new, action = create) { name -> shell.scope.attempt(shell) { t.create("catalog", fields("projectId" to js(book.projectId), "name" to js(name), "columns" to columns(listOf(CatalogColumn(newId(), firstColumn))))) } } }) { Icon(Icons.Rounded.Add, null); Text(stringResource(R.string.add)) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { for (c in book.catalogs) key(c.id) { CatalogBox(c, may) } }
}

private fun newId() = java.util.UUID.randomUUID().toString().take(8)
private fun columns(all: List<CatalogColumn>) = JsonArray(all.map { buildJsonObject { put("id", it.id); put("name", it.name); put("type", it.type) } })
private fun rows(all: List<CatalogRow>) = JsonArray(all.map { r -> buildJsonObject { put("id", r.id); put("cells", JsonObject(r.cells)) } })

@Composable
private fun CatalogBox(c: Catalog, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    val save = stringResource(R.string.save); val rename = stringResource(R.string.rename); val more = stringResource(R.string.actions_for, c.name)
    val rowTitle = stringResource(R.string.row); val addColumn = stringResource(R.string.add_column)
    var target by remember { mutableStateOf<Pair<CatalogRow, CatalogColumn>?>(null) }
    fun cell(row: CatalogRow, col: CatalogColumn, v: JsonPrimitive) = t.patch("catalog", c.id, mapOf("rows" to rows(c.rows.map { if (it.id == row.id) it.copy(cells = it.cells + (col.id to v)) else it })))
    val pick = rememberImagePicker(c.projectId) { img -> target?.let { (r, col) -> cell(r, col, JsonPrimitive(img.id)) } }
    Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(titleOf(c.name), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
        if (may) {
            TextButton({ t.patch("catalog", c.id, mapOf("rows" to rows(c.rows + CatalogRow(newId())))) }) { Text(stringResource(R.string.add_row)) }
            IconButton({ shell.menu(c.name) {
                val state by t.state.collectAsState()
                val now = state.boot?.catalogs?.find { it.id == c.id } ?: c
                listOf(
                    MenuItem.Entry(rename) { shell.prompt = Prompt(rename, now.name, action = save) { t.patch("catalog", c.id, mapOf("name" to JsonPrimitive(it))) } },
                    MenuItem.Entry(addColumn, sub = { listOf("text" to R.string.col_text, "number" to R.string.col_number, "image" to R.string.col_image, "task" to R.string.col_task).map { (type, name) ->
                        MenuItem.Entry(stringResource(name)) { shell.prompt = Prompt(addColumn, action = save) { t.patch("catalog", c.id, mapOf("columns" to columns(now.columns + CatalogColumn(newId(), it, type)))) } }
                    } }),
                    MenuItem.Head(stringResource(R.string.columns)),
                ) + now.columns.map { col -> MenuItem.Entry(col.name, sub = { listOf(
                    MenuItem.Entry(rename) { shell.prompt = Prompt(rename, col.name, action = save) { n -> t.patch("catalog", c.id, mapOf("columns" to columns(now.columns.map { if (it.id == col.id) it.copy(name = n) else it }))) } },
                    MenuItem.Entry(stringResource(R.string.delete_column), danger = true, enabled = now.columns.size > 1) { t.patch("catalog", c.id, mapOf("columns" to columns(now.columns - col))) },
                ) }) } + listOf(MenuItem.Line, MenuItem.Entry(stringResource(R.string.to_trash), danger = true) { t.trash("catalog", c.id) })
            } }) { Icon(Icons.Rounded.MoreVert, more) }
        }
    }
    CatalogTable(
        c, onCell = if (!may) null else ({ row, col ->
            val old = row.cells[col.id]?.contentOrNull.orEmpty()
            when (col.type) {
                "image" -> { target = row to col; pick() }
                "task" -> shell.menu(col.name) { val ws = t.state.value.ws; listOf(MenuItem.Filter(stringResource(R.string.search)), MenuItem.Entry(stringResource(R.string.none)) { cell(row, col, JsonPrimitive("")) }) + ws?.tasks.orEmpty().filter { it.projectId == c.projectId && !ws!!.isDoc(it) && ws.isActive(it) }.map { x -> MenuItem.Entry("$${x.ref} ${titleOf(x.title)}", check = x.id == old) { cell(row, col, JsonPrimitive(x.id)) } } }
                else -> shell.prompt = Prompt(col.name, old, action = save) { v -> cell(row, col, if (col.type == "number") v.replace(',', '.').toDoubleOrNull()?.let(::JsonPrimitive) ?: JsonPrimitive(v) else JsonPrimitive(v)) }
            }
        }),
        onRow = if (!may) null else ({ row -> shell.menu(rowTitle) { listOf(MenuItem.Entry(stringResource(R.string.delete_row), danger = true) { t.patch("catalog", c.id, mapOf("rows" to rows(c.rows.filter { it.id != row.id }))) }) } }),
    )
}

/** The whole book as one text, to read and to pass on. */
private fun LazyListScope.readPart(book: Book, state: TaskerState) {
    item("export") {
        val context = LocalContext.current
        val name = state.ws?.project(book.projectId)?.name.orEmpty()
        var settled by remember { mutableStateOf(false) }
        Row(Modifier.padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            FilterChip(settled, { settled = !settled }, { Text(stringResource(R.string.only_settled)) })
            TextButton({
                val text = "# $name\n\n" + book.sections.filter { !settled || it.maturity == Maturity.Settled }.joinToString("\n\n") { "#".repeat(it.level + 1) + " ${it.num} ${it.task.title}\n\n${it.task.desc}".trimEnd() }
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/markdown").putExtra(Intent.EXTRA_SUBJECT, name).putExtra(Intent.EXTRA_TEXT, text), null))
            }) { Icon(Icons.Rounded.Share, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.export_markdown)) }
        }
    }
    items(book.sections, { "r-${it.id}" }) { s ->
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(8.dp)) {
            Text("${s.num} ${titleOf(s.task.title)}", style = if (s.level == 1) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.titleLarge)
            if (s.task.desc.isNotBlank()) MarkdownField(s.task.desc, {}, rememberEditorServices(book.projectId, s.id), true, "", Modifier.fillMaxWidth())
        }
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
