package com.aiyu.tasker.pages

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.editor.*
import com.aiyu.tasker.engine.live.IDLE_MS
import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.live.Person
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.serialization.json.JsonPrimitive

private val Icons1 = listOf("📄", "📝", "💡", "📌", "📚", "🎯")
private val Icons2 = listOf("🗓️", "🧠", "🛒", "🏠", "💼", "⭐")
private const val FACES = 5

fun addPage(shell: Shell, projectId: String, parentId: String?) = shell.scope.attempt(shell) { shell.tasker.openNote(shell.tasker.addNote(projectId, parentId)) }

/** One page: written together with everybody else who has it open. [beside]: it stands in the side pane. */
@Composable
fun PageScreen(state: TaskerState, id: String, beside: Boolean, onBack: () -> Unit) {
    val shell = LocalShell.current
    val notes = state.boot?.notes.orEmpty()
    val note = notes.find { it.id == id } ?: return
    val alone = state.file == id
    val canWrite = state.mayEdit(note.projectId)
    val owns = state.owns(note.projectId)
    val live = rememberLivePage(id, state.boot?.live == true)
    val people = live?.state?.collectAsState()?.value
    val services = rememberEditorServices(note.projectId, pageId = id)
    val source = if (live != null) EditorSource.Live(live) else rememberText(note, canWrite)
    val copy = rememberCopy()
    val jumps = remember(id) { MutableSharedFlow<List<Int>>(extraBufferCapacity = 1) }
    val kids = remember(notes, id) { notes.filter { it.parentId == id }.sortedBy { it.order } }
    val menuTitle = note.title.ifBlank { stringResource(R.string.untitled_page) }

    Scaffold(
        Modifier.fillMaxSize().sharedSurface("page-$id"),
        containerColor = MaterialTheme.colorScheme.surface,
        topBar = {
            TopAppBar(
                title = {},
                navigationIcon = { if (!alone) IconButton(onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) } },
                actions = {
                    people?.people?.let { Faces(it) { to -> jumps.tryEmit(to) } }
                    if (!canWrite) Small(stringResource(R.string.view_only), Modifier.padding(horizontal = 8.dp))
                    if (beside) IconButton({ shell.tasker.setView(View.Notes); shell.tasker.openNote(id) }) { Icon(Icons.Rounded.OpenInFull, stringResource(R.string.full_size)) }
                    IconButton({ if (owns) shell.open(Layer.Share(id)) else copy(shell.tasker.api.shareLink(id)) }) { Icon(Icons.Rounded.Share, stringResource(if (owns) R.string.share_menu else R.string.copy_link)) }
                    IconButton({ shell.menu(menuTitle) { noteMenu(shell, id) { p, n -> addPage(shell, p?.id ?: n!!.projectId, n?.id) } } }) { Icon(Icons.Rounded.MoreVert, stringResource(R.string.more)) }
                },
            )
        },
    ) { padding ->
        PageEditor(
            source, services, Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding(),
            PaddingValues(start = 20.dp, end = 20.dp, bottom = 120.dp),
            jumps = jumps,
            header = {
                Column(Modifier.padding(bottom = 12.dp), Arrangement.spacedBy(4.dp)) {
                    if (!alone) Path(state, notes, note)
                    if (people?.full == true) Text(stringResource(R.string.page_full), color = MaterialTheme.colorScheme.error)
                    PageIcon(note, canWrite)
                    TitleField(note.title, stringResource(R.string.untitled_page), canWrite, "page") { shell.tasker.patch("note", id, mapOf("title" to JsonPrimitive(it.take(500)))) }
                    Small(stringResource(R.string.edited_at, dateTime(note.updatedAt)))
                }
            },
            footer = {
                Column(Modifier.padding(top = 24.dp), Arrangement.spacedBy(4.dp)) {
                    if (kids.isNotEmpty() || canWrite) SectionTitle(stringResource(R.string.subpages))
                    for (k in kids) Row(
                        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).clickable { shell.tasker.openNote(k.id) }.heightIn(min = 48.dp).padding(horizontal = 12.dp),
                        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                    ) { Text(k.icon.ifEmpty { "📄" }); Text(k.title.ifBlank { stringResource(R.string.untitled_page) }) }
                    if (canWrite) TextButton({ addPage(shell, note.projectId, id) }) { Icon(Icons.Rounded.Add, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.add_subpage)) }
                }
            },
        )
    }
}

@Composable
private fun rememberLivePage(id: String, live: Boolean): LivePage? {
    val shell = LocalShell.current
    var page by remember(id, live) { mutableStateOf<LivePage?>(null) }
    DisposableEffect(id, live) {
        page = if (live) shell.tasker.joinPage(id) else null
        onDispose { page?.leave() }
    }
    return page
}

/** Without a live server the text is saved shortly after the last letter, and when the page is left. */
@Composable
private fun rememberText(note: Note, canWrite: Boolean): EditorSource {
    val shell = LocalShell.current
    var draft by remember(note.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(draft) { draft?.let { delay(800); shell.tasker.saveNote(note.id, it); if (draft == it) draft = null } }
    DisposableEffect(note.id) { onDispose { draft?.let { shell.tasker.saveNote(note.id, it) } } }
    return EditorSource.Markdown(draft ?: note.desc, { draft = it }, !canWrite)
}

/** Who else is here. A tap tells what each of them is doing, and leads to where they write. */
@Composable
private fun Faces(people: List<Person>, jump: (List<Int>) -> Unit) {
    if (people.isEmpty()) return
    val shell = LocalShell.current
    val names = people.map { personName(it) }
    val label = stringResource(R.string.also_here, names.joinToString())
    val busy = whoWrites(people)
    Row(
        Modifier.animateContentSize().clip(CircleShape).clickable(role = Role.Button) {
            shell.menu(label) {
                // As they are when it opens; who left or moved on in the meantime is only a line that is no longer right.
                people.mapIndexed { i, p ->
                    val doing = stringResource(if (p.id in busy) R.string.person_writing else R.string.person_idle)
                    MenuItem.Entry("${names[i]} · $doing", { Avatar(p.avatar.ifEmpty { names[i].take(1) }, size = 28.dp) }, enabled = p.caret != null) { p.caret?.let { jump(it.path) } }
                }
            }
        }.heightIn(min = 48.dp).padding(horizontal = 6.dp).semantics { contentDescription = label },
        Arrangement.spacedBy((-8).dp), Alignment.CenterVertically,
    ) {
        people.take(FACES).forEachIndexed { i, p ->
            Box {
                Avatar(p.avatar.ifEmpty { names[i].take(1) }, size = 28.dp)
                if (p.id in busy) Box(Modifier.align(Alignment.BottomEnd).size(10.dp).background(MaterialTheme.colorScheme.surface, CircleShape).padding(2.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
            }
        }
        if (people.size > FACES) Small("+${people.size - FACES}", Modifier.padding(start = 12.dp))
    }
}

/** The ids of those who write right now. Nobody reports that they stopped, so it looks again every second. */
@Composable
private fun whoWrites(people: List<Person>): Set<Int> {
    fun now() = System.currentTimeMillis().let { t -> people.filter { it.caret != null && t - it.wroteAt < IDLE_MS }.map { it.id }.toSet() }
    var ids by remember(people) { mutableStateOf(now()) }
    LaunchedEffect(people) { while (ids.isNotEmpty()) { delay(1000); ids = now() } }
    return ids
}

@Composable
private fun personName(p: Person) = when {
    !p.guest -> p.name
    p.name.isBlank() -> stringResource(R.string.guest_n, p.id)
    else -> stringResource(R.string.guest_named, p.name)
}

@Composable
private fun Path(state: TaskerState, notes: List<Note>, note: Note) {
    val shell = LocalShell.current
    val p = state.ws?.project(note.projectId)
    Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(2.dp), Alignment.CenterVertically) {
        if (p != null) Crumb(p.name, { Dot(hexColor(p.color)) }) { shell.tasker.setView(View.Notes); shell.tasker.setScope(p.id) }
        for (n in notePath(notes, note.id).dropLast(1)) { Small("/"); Crumb(n.title.ifBlank { stringResource(R.string.untitled_page) }, { Text(n.icon) }) { shell.tasker.openNote(n.id) } }
    }
}

@Composable
private fun Crumb(text: String, lead: @Composable () -> Unit, onClick: () -> Unit) = Row(
    Modifier.clip(MaterialTheme.shapes.small).clickable(onClick = onClick).heightIn(min = 40.dp).padding(horizontal = 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
) { lead(); Small(text) }

@Composable
private fun PageIcon(note: Note, canWrite: Boolean) {
    val shell = LocalShell.current
    if (!canWrite) { if (note.icon.isNotEmpty()) Text(note.icon, style = MaterialTheme.typography.displaySmall); return }
    val set: (String) -> Unit = { shell.tasker.patch("note", note.id, mapOf("icon" to JsonPrimitive(it))) }
    val title = stringResource(R.string.page_icon)
    val open = {
        shell.menu(title) {
            listOf(
                MenuItem.Chips("", Icons1.map { e -> Chip(e, note.icon == e) { set(e) } }), MenuItem.Chips("", Icons2.map { e -> Chip(e, note.icon == e) { set(e) } }),
                MenuItem.Input(stringResource(R.string.other_icon)) { set(it.take(16)) },
            ) + if (note.icon.isEmpty()) emptyList() else listOf(MenuItem.Entry(stringResource(R.string.remove_icon)) { set("") })
        }
    }
    if (note.icon.isEmpty()) TextButton(open) { Text(stringResource(R.string.add_icon)) }
    else Text(note.icon, Modifier.clip(MaterialTheme.shapes.medium).clickable(onClickLabel = title, onClick = open).padding(8.dp), style = MaterialTheme.typography.displaySmall)
}
