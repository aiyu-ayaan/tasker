package com.aiyu.tasker.pages

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.TaskAlt
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

private const val NOW = 12
private const val NEXT = 8
private const val RECENT = 24

private val Marks = Regex("""!\[[^]]*]\([^)]*\)|!\[\[[^]]*]]|\[!\w+]""")
/** Lines that are all sign: the rule under a table's head (or across the page), and the fences of code. */
// Dashes only repeat with something between them: else a long line of them with a title behind it takes Android's Regex minutes.
private val Frames = Regex("""(?m)^[ \t]*(?:\|?[ \t]*:?-{3,}:?(?:(?:[ \t]*\|[ \t]*|[ \t]+):?-{3,}:?)*[ \t]*\|?|(?:```|~~~).*)[ \t]*(?:\n|$)""")
private val Cells = Regex("""[ \t]*\|[ \t]*""")
private val Links = Regex("""\[([^]]*)]\([^)]*\)""")
private val Leads = Regex("""(?m)^\s*(?:[-*+>]\s+|\d+\.\s+|#+\s+)?(?:\[[ xX]]\s+)?""")
private val Signs = Regex("""[*_`~]+|[▾▸▥⟳] ?|(?<=`)\$|\$(?=`)""")
/** TeX, inline or a block: its signs are not Markdown. */
private val Formulas = Regex("""(?m)\$\`([^`\n]*)`\$|^[ \t]*```math[ \t]*\n([\s\S]*?)(?:\n[ \t]*```[ \t]*$|\z)""")

/** The beginning of a page without its Markdown, numbers of tasks turned into their titles. */
internal fun excerpt(md: String, ws: Workspace): String {
    val formulas = mutableListOf<String>()
    val held = Formulas.replace(md.take(600)) { m -> formulas += (m.groups[1] ?: m.groups[2])!!.value; "\u0000${formulas.lastIndex}\u0000" }
    val plain = held.replace(Frames, "").replace(Marks, "").replace(Links, "$1").replace(Cells, "  ").replace(Leads, "").replace(Signs, "").trim()
    val named = REF_PATTERN.replace(plain) { m -> m.groupValues[1] + (ws.tasks.find { it.ref == m.groupValues[2].toInt() }?.title?.ifBlank { null } ?: "$${m.groupValues[2]}") }
    return formulas.foldIndexed(named) { i, text, tex -> text.replace("\u0000$i\u0000", tex) }
}

/** What is worked on, what comes next, and the pages by the day they were last written on. */
@Composable
fun Overview(state: TaskerState, padding: PaddingValues) {
    val shell = LocalShell.current
    val ws = state.ws ?: return
    val boot = state.boot ?: return
    val ids = state.projectIds
    val parts = remember(boot, ids) { shownParts(boot, ws.projects.filter { it.id in ids }) }
    val work = remember(ws, ids) { workNow(ws, ids, NEXT) }
    val notes = remember(state.pages, ids) { state.pages.filter { it.projectId in ids }.sortedByDescending { it.updatedAt }.take(RECENT) }
    val days = remember(notes) { notesByDay(notes) }
    val pages = parts.notes || notes.isNotEmpty()
    val many = ids.size > 1

    val tasks: LazyListScope.() -> Unit = {
        item(key = "now") { SectionTitle(stringResource(R.string.in_progress), Modifier.padding(horizontal = 12.dp), work.now.size.takeIf { it > 0 }?.toString()) }
        items(work.now.take(NOW), { "t-${it.id}" }) { t -> Line(ws, t, state, many, Modifier.animateItem()) }
        if (work.now.size > NOW) item { TextButton({ shell.tasker.setView(View.Plan) }) { Text(stringResource(R.string.more_in_plan, work.now.size - NOW)) } }
        if (work.now.isEmpty()) item(key = "none") {
            if (work.next.isEmpty()) EmptyState(Icons.Rounded.TaskAlt, stringResource(R.string.no_tasks), stringResource(R.string.no_tasks_hint))
            else Text(stringResource(R.string.nothing_in_progress), Modifier.padding(horizontal = 12.dp, vertical = 8.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (work.next.isNotEmpty()) item(key = "next") { SectionTitle(stringResource(R.string.up_next), Modifier.padding(horizontal = 12.dp).padding(top = 8.dp)) }
        items(work.next, { "t-${it.id}" }) { t -> Line(ws, t, state, many, Modifier.animateItem()) }
    }
    // Under the tasks the heading keeps its distance; beside them it stands on one line with theirs.
    fun LazyListScope.log(above: Dp) {
        if (parts.tasks) item(key = "pages") { SectionTitle(stringResource(R.string.pages), Modifier.padding(horizontal = 12.dp).padding(top = above)) }
        if (notes.isEmpty()) item(key = "nopages") { EmptyState(Icons.Rounded.Description, stringResource(R.string.no_pages), stringResource(R.string.no_pages_hint)) }
        for (d in days) {
            item(key = "d-${d.day}") { Text(dayLabel(d.day, d.ago), Modifier.padding(start = 12.dp, top = 12.dp, bottom = 4.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge) }
            items(d.notes, { "n-${it.id}" }) { n -> PageEntry(ws, n, many, Modifier.animateItem()) }
        }
    }
    val inset = PaddingValues(start = 12.dp, end = 12.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom(96.dp))
    // Held here: between one column and two the places stay.
    val left = rememberLazyListState()
    val right = rememberLazyListState()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        if (maxWidth >= 760.dp && parts.tasks && pages) Row(Modifier.widthIn(max = 1200.dp).align(Alignment.TopCenter)) {
            LazyColumn(Modifier.weight(1f), left, inset, content = tasks)
            LazyColumn(Modifier.weight(1f), right, inset) { log(0.dp) }
        } else LazyColumn(Modifier.fillMaxSize(), left, inset) {
            if (parts.tasks) tasks()
            if (pages) log(8.dp)
        }
    }
}

@Composable
private fun Line(ws: Workspace, t: Task, state: TaskerState, project: Boolean, modifier: Modifier) {
    val shell = LocalShell.current
    TaskRow(ws, t, modifier, project = project, milestone = true, picked = isBeside(state.selected, t.id), multi = state.multi, canEdit = state.mayEdit(t.projectId), onMenu = { shell.menu(t.title) { taskMenu(shell, t.id) } }) { shell.tasker.select(t.id) }
}

@Composable
private fun PageEntry(ws: Workspace, n: Note, project: Boolean, modifier: Modifier) {
    val shell = LocalShell.current
    val text = remember(n.desc, ws) { excerpt(n.desc, ws) }
    val tasks = remember(n.desc, ws) { refsIn(n.desc).distinct().mapNotNull { r -> ws.tasks.find { it.ref == r && !ws.isDoc(it) } } }
    Surface({ shell.tasker.openNote(n.id) }, modifier.fillMaxWidth().padding(vertical = 4.dp).sharedSurface("page-${n.id}"), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(n.icon.ifEmpty { "📄" })
                Text(n.title.ifBlank { stringResource(R.string.untitled_page) }, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Small(timeOf(n.updatedAt))
            }
            if (text.isNotEmpty()) Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            if (project || tasks.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (project) ws.project(n.projectId)?.let { ProjectMark(it); Small(it.name) }
                if (tasks.isNotEmpty()) Small(stringResource(R.string.tasks_done, tasks.count { it.isDone() }, tasks.size))
            }
        }
    }
}

@Composable
internal fun timeOf(iso: String): String = remember(iso) {
    runCatching { DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).format(Instant.parse(iso).atZone(ZoneId.systemDefault())) }.getOrDefault("")
}

@Composable
private fun dayLabel(day: LocalDate, ago: Int): String = when (ago) {
    0 -> stringResource(R.string.today)
    1 -> stringResource(R.string.yesterday)
    else -> day.format(DateTimeFormatter.ofPattern(if (day.year == LocalDate.now().year) "EEE d MMMM" else "EEE d MMMM yyyy", Locale.getDefault()))
}
