package com.aiyu.tasker.pages

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.editor.PageText
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.serialization.json.JsonPrimitive

/** The same as `src/client/notes/PageJobs.tsx`. */

internal val PageJob.label: Int get() = when (this) {
    PageJob.Links -> R.string.job_links
    PageJob.Todo -> R.string.job_todo
    PageJob.Meeting -> R.string.job_meeting
    PageJob.Journal -> R.string.job_journal
}

/** New pages whose fields are asked for once. Only here: another device need not ask again. */
private val asking = mutableStateMapOf<String, Unit>()

private fun day(): String = LocalDate.now().format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG))

/** Gives the open page a job, and its text the form that the job needs. */
private fun begin(shell: Shell, note: Note, job: PageJob?, text: PageText, meeting: String) {
    shell.tasker.patch("note", note.id, mapOf("job" to JsonPrimitive(job?.id ?: PLAIN_JOB)))
    when (job) {
        PageJob.Links -> text.edit(::asLinkList)
        PageJob.Todo -> text.edit { it.ifBlank { "- [ ] " } }
        PageJob.Meeting -> text.edit { md -> if (md.isBlank()) { asking[note.id] = Unit; meeting } else md }
        else -> {}
    }
}

@Composable
private fun meetingText(): String = listOf(
    stringResource(R.string.job_date) + ":", stringResource(R.string.job_people) + ":", "## " + stringResource(R.string.job_notes),
    "## " + stringResource(R.string.job_decisions), "## " + stringResource(R.string.job_action_items), "- [ ] ",
).joinToString("\n\n")

/** For the menu of a page: what it is for, and a new one like it. */
@Composable
internal fun jobMenu(shell: Shell, note: Note, text: PageText): List<MenuItem> {
    if (note.isCanvas) return emptyList()
    val now = PageJob.of(note.job)
    val meeting = meetingText()
    return listOf(
        MenuItem.Entry(stringResource(R.string.job_this_page_is), sub = {
            listOf(MenuItem.Entry(stringResource(R.string.job_plain), check = now == null) { begin(shell, note, null, text, "") }) +
                PageJob.entries.map { j -> MenuItem.Entry("${j.icon} ${stringResource(j.label)}", check = now == j) { begin(shell, note, j, text, meeting) } }
        }),
        MenuItem.Entry(stringResource(R.string.job_use_again), enabled = !(text.md ?: note.desc).isBlank() || now != null) {
            val again = skeleton(text.md ?: note.desc)
            val id = shell.tasker.addNote(note.projectId, note.parentId, titleAgain(note.title), again, job = note.job, icon = note.icon)
            if (blanksOf(again).isNotEmpty()) asking[id] = Unit
        },
        MenuItem.Line,
    )
}

/** What a page does for its reader, above its text. */
@Composable
internal fun JobBar(state: TaskerState, note: Note, text: PageText, canWrite: Boolean, doneShown: Boolean, setDoneShown: (Boolean) -> Unit) {
    val md = text.md ?: return
    val notes = state.boot?.notes.orEmpty()
    val parent = notes.find { it.id == note.parentId }
    when {
        canWrite && note.id in asking && blanksOf(md).isNotEmpty() -> Blanks(note, md, text)
        parent?.job == PageJob.Journal.id -> if (canWrite) Day(notes, note, parent, md, text)
        note.job.isEmpty() -> if (canWrite) Offer(notes, note, md, text)
        else -> when (PageJob.of(note.job)) {
            // Links that are not entries, after an undo for example: ask again instead of calling the page empty.
            PageJob.Links -> if (canWrite && savedLinks(md).isEmpty() && asLinkList(md) != md) Offer(notes, note, md, text, PageJob.Links) else Links(md, text)
            PageJob.Todo -> Todo(md, doneShown, setDoneShown)
            PageJob.Meeting -> if (canWrite) Meeting(note, md, text)
            PageJob.Journal -> Journal(notes, note, canWrite)
            null -> {}
        }
    }
}

@Composable
private fun Bar(content: @Composable ColumnScope.() -> Unit) = OutlinedCard(Modifier.fillMaxWidth().padding(vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(8.dp), content = content)
}

@Composable
private fun Buttons(content: @Composable FlowRowScope.() -> Unit) = FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End), content = content)

/** One question at most, and only when the page looks like something. */
@Composable
private fun Offer(notes: List<Note>, note: Note, md: String, text: PageText, given: PageJob? = null) {
    val shell = LocalShell.current
    val names = listOf(stringResource(R.string.job_action_items))
    val meeting = meetingText()
    val noticed = remember(md, notes, note.projectId) { if (md.isBlank()) habitOf(notes, note.projectId) else noticeJob(md, names) }
    val job = given ?: noticed ?: return
    val actions = if (job == PageJob.Meeting) actionItems(md, names).size else 0
    Bar {
        Text("${job.icon} " + when {
            md.isBlank() -> stringResource(R.string.job_another, stringResource(job.label))
            actions > 0 -> pluralStringResource(R.plurals.job_offer_tasks, actions, actions)
            job == PageJob.Links -> stringResource(R.string.job_offer_links)
            else -> stringResource(R.string.job_offer_todo)
        })
        Buttons {
            TextButton({ begin(shell, note, null, text, "") }) { Text(stringResource(R.string.job_no)) }
            FilledTonalButton({
                begin(shell, note, job, text, meeting)
                if (actions > 0) makeTasks(shell, note, md, text, names)
            }) { Text(stringResource(R.string.job_yes)) }
        }
    }
}

@Composable
private fun Blanks(note: Note, md: String, text: PageText) {
    val date = stringResource(R.string.job_date)
    val names = remember(note.id) { blanksOf(md) }
    val answers = remember(note.id) { mutableStateMapOf(date to day()) }
    Bar {
        for (name in names) OutlinedTextField(answers[name].orEmpty(), { answers[name] = it.take(300) }, Modifier.fillMaxWidth(), label = { Text(name) }, singleLine = true)
        Buttons {
            TextButton({ asking.remove(note.id) }) { Text(stringResource(R.string.job_skip)) }
            FilledTonalButton({ val given = answers.toMap(); asking.remove(note.id); text.edit { fillBlanks(it, given) } }) { Text(stringResource(R.string.job_fill_in)) }
        }
    }
}

@Composable
private fun Links(md: String, text: PageText) {
    val context = LocalContext.current
    val links = remember(md) { savedLinks(md) }
    val waiting = links.filter { !it.opened }
    // Another one at each visit; it stays while the page is open.
    var turn by remember { mutableIntStateOf((0..999).random()) }
    if (waiting.isEmpty()) return Bar { Text("${PageJob.Links.icon} " + stringResource(if (links.isEmpty()) R.string.job_links_empty else R.string.job_all_opened)) }
    val one = waiting[turn % waiting.size]
    Bar {
        Small("${PageJob.Links.icon} " + pluralStringResource(R.plurals.job_not_opened, waiting.size, waiting.size))
        TextButton({
            openAddress(context, one.url)
            text.edit { tickLink(it, one.url) }
        }, contentPadding = PaddingValues(0.dp)) { Text(one.title.ifEmpty { one.url.substringAfter("://").removePrefix("www.") }, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        if (waiting.size > 1) Buttons { TextButton({ turn++ }) { Text(stringResource(R.string.job_another_one)) } }
    }
}

private fun openAddress(context: android.content.Context, url: String) {
    try { context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))) } catch (_: android.content.ActivityNotFoundException) { }
}

@Composable
private fun Todo(md: String, doneShown: Boolean, setDoneShown: (Boolean) -> Unit) {
    val now = remember(md) { checkedOf(md) }
    if (now.all == 0) return
    Bar {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            LinearProgressIndicator({ now.done / now.all.toFloat() }, Modifier.weight(1f))
            Small(stringResource(R.string.job_done_of, now.done, now.all))
        }
        if (now.done > 0) Buttons { TextButton({ setDoneShown(!doneShown) }) { Text(stringResource(if (doneShown) R.string.job_hide_done else R.string.job_show_done)) } }
    }
}

/** Each open action item becomes a task, and its number takes the place of the words. Without a connection the numbers come later, if the page is still open. */
private fun makeTasks(shell: Shell, note: Note, md: String, text: PageText, names: List<String>, onDone: () -> Unit = {}) {
    val made = actionItems(md, names).map { it to shell.tasker.addTask(taskTitle(it), Place(note.projectId)) }
    shell.scope.attempt(shell) {
        try { for ((item, id) in made) shell.tasker.numbered(id)?.let { t -> text.edit { asTask(it, item, t.ref, names) } } } finally { onDone() }
    }
}

@Composable
private fun Meeting(note: Note, md: String, text: PageText) {
    val shell = LocalShell.current
    val names = listOf(stringResource(R.string.job_action_items))
    var busy by remember(note.id) { mutableStateOf(false) }
    val n = remember(md) { actionItems(md, names).size }
    if (n == 0) return
    Bar {
        Text("${PageJob.Meeting.icon} " + pluralStringResource(R.plurals.job_actions_open, n, n))
        Buttons { FilledTonalButton({ busy = true; makeTasks(shell, note, md, text, names) { busy = false } }, enabled = !busy) { Text(stringResource(R.string.job_make_tasks)) } }
    }
}

@Composable
private fun Journal(notes: List<Note>, note: Note, canWrite: Boolean) {
    val shell = LocalShell.current
    val (page, left) = remember(notes) { journalOf(notes, note.id) }
    if (page == null && !canWrite) return
    Bar {
        Text("${PageJob.Journal.icon} " + if (left.isEmpty()) day() else pluralStringResource(R.plurals.job_left_open, left.size, left.size))
        Buttons {
            FilledTonalButton({
                if (page != null) shell.tasker.openNote(page.id)
                else shell.tasker.addNote(note.projectId, note.id, LocalDate.now().toString(), icon = "🗓️")
            }) { Text(stringResource(if (page != null) R.string.job_open_today else R.string.job_start_today)) }
        }
    }
}

/** A page of a journal: what was left open on the day before it. */
@Composable
private fun Day(notes: List<Note>, note: Note, journal: Note, md: String, text: PageText) {
    if (note.title != LocalDate.now().toString()) return
    val here = checkedOf(md).open
    val left = journalOf(notes, journal.id).second.filter { it !in here && "[x] $it" !in md }
    if (left.isEmpty()) return
    Bar {
        Text("${PageJob.Journal.icon} " + pluralStringResource(R.plurals.job_left_open, left.size, left.size))
        Buttons { FilledTonalButton({ text.edit { addTodos(it, left) } }) { Text(stringResource(R.string.job_bring_over)) } }
    }
}

/** How much waits in a page, for the lists of pages. */
@Composable
internal fun waitingIn(n: Note): String? = when (PageJob.of(n.job)) {
    PageJob.Links -> remember(n.desc) { savedLinks(n.desc).count { !it.opened } }.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.job_not_opened, it, it) }
    PageJob.Todo -> remember(n.desc) { checkedOf(n.desc).open.size }.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.job_still_open, it, it) }
    else -> null
}

private val ADDRESS = Regex("""https?://[^\s<>]+""", RegexOption.IGNORE_CASE)

/** What another app shared: links go to a page for links, other text becomes a page. */
@Composable
fun TakeShared(state: TaskerState) {
    val shell = LocalShell.current
    val res = LocalResources.current
    val context = LocalContext.current
    val shared = shell.shared
    LaunchedEffect(shared, state.boot != null) {
        val boot = state.boot
        if (shared == null || boot == null) return@LaunchedEffect
        shell.shared = null
        fun say(text: String) = android.widget.Toast.makeText(context, text, android.widget.Toast.LENGTH_LONG).show()
        // The project at hand first, then any other one.
        val project = (listOfNotNull(boot.projects.find { it.id == state.scope }, boot.projects.find { it.id == state.lastProject }) + boot.projects).firstOrNull { state.mayEdit(it.id) }
        val urls = ADDRESS.findAll(shared.text).map { it.value.trimEnd('.', ',', ')', '"') }.distinct().toList()
        if (urls.isEmpty()) {
            if (project == null) return@LaunchedEffect say(res.getString(R.string.job_nowhere))
            shell.tasker.addNote(project.id, title = shared.title, desc = shared.text)
            return@LaunchedEffect
        }
        val links = urls.map { SavedLink(it, if (urls.size == 1) shared.title.replace(Regex("\\s+"), " ").trim().take(200) else "") }
        fun save(n: Note) {
            // As it is now: the menu may have been open for a while.
            val now = shell.tasker.state.value.boot?.notes?.find { it.id == n.id } ?: n
            shell.tasker.saveText("note", now.id, now.desc, addLinks(now.desc, links))
            say(res.getString(R.string.job_link_saved, now.title.ifBlank { res.getString(R.string.job_links) }))
        }
        val pages = boot.notes.filter { it.job == PageJob.Links.id && state.mayEdit(it.projectId) }.sortedByDescending { it.updatedAt }
        if (pages.size == 1) return@LaunchedEffect save(pages[0])
        if (pages.isEmpty() && project == null) return@LaunchedEffect say(res.getString(R.string.job_nowhere))
        shell.menu(res.getString(R.string.job_save_to)) {
            pages.map { p -> MenuItem.Entry("${p.icon.ifEmpty { PageJob.Links.icon }} ${p.title.ifBlank { stringResource(R.string.job_links) }}") { save(p) } } +
                listOfNotNull(project?.let { p ->
                    val title = stringResource(R.string.job_saved_links)
                    MenuItem.Entry("${stringResource(R.string.job_new_links_page)} · ${p.name}") { shell.tasker.addNote(p.id, title = title, desc = addLinks("", links), job = PageJob.Links.id, icon = PageJob.Links.icon) }
                })
        }
    }
}
