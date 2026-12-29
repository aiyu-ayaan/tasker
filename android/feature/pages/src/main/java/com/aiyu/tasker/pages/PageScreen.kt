package com.aiyu.tasker.pages

import androidx.compose.animation.*
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Gesture
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.serialization.json.JsonPrimitive

private val PageIcons = listOf("📄", "📝", "💡", "📌", "📚", "🎯", "🗓️", "🧠", "🛒", "🏠", "💼", "⭐")

fun addPage(shell: Shell, projectId: String, parentId: String?, canvas: Boolean = false) = shell.scope.attempt(shell) { shell.tasker.openNote(shell.tasker.addNote(projectId, parentId, canvas = canvas)) }

/** Asks whether it is to be a page or a canvas, where the project takes both. */
fun askPage(shell: Shell, title: String, projectId: String, parentId: String?, onDone: () -> Unit = {}) {
    val kinds = listOf(false, true).filter(shell.tasker.state.value.ws?.project(projectId)::takesNote)
    if (kinds.size == 1) { addPage(shell, projectId, parentId, kinds[0]); return onDone() }
    shell.menu(title) { listOf(
        MenuItem.Entry(stringResource(R.string.new_page), { Icon(Icons.Rounded.Description, null) }) { addPage(shell, projectId, parentId); onDone() },
        MenuItem.Entry(stringResource(R.string.cv_new), { Icon(Icons.Rounded.Gesture, null) }) { addPage(shell, projectId, parentId, true); onDone() },
    ) }
}

/** One page: written together with everybody else who has it open. [beside]: it stands in the side pane. */
@Composable
fun PageScreen(state: TaskerState, id: String, beside: Boolean, onMenu: (() -> Unit)? = null, onBack: () -> Unit) {
    val shell = LocalShell.current
    val notes = state.pages
    // As stored: the title field edits the name the page really has.
    val note = state.boot?.notes?.find { it.id == id } ?: return
    val shownTitle = notes.find { it.id == id }?.title.orEmpty()
    val alone = state.file == id
    val canWrite = state.mayEdit(note.projectId)
    val owns = state.owns(note.projectId)
    val canvas = note.isCanvas
    // A canvas has no text to write in together; who is there comes from its own room.
    val live = if (canvas) null else rememberLivePage(id, state.boot?.live == true)
    var drawing by remember(id) { mutableStateOf(emptyList<PersonRow>()) }
    val people = live?.state?.collectAsState()?.value
    val text = remember(id) { PageText() }
    val job = PageJob.of(note.job)
    // Followed from here, a saved link counts as opened.
    val services = rememberEditorServices(note.projectId, pageId = id, onOpen = { url -> if (job == PageJob.Links && canWrite) text.edit { tickLink(it, url) } })
    var doneShown by rememberSaveable { mutableStateOf(false) }
    val source = if (live != null) EditorSource.Live(live) else rememberText(note, canWrite && !(state.boot?.live == true && state.unsent(id)))
    val copy = rememberCopy()
    val jumps = remember(id) { MutableSharedFlow<List<Int>>(extraBufferCapacity = 1) }
    val kids = remember(notes, id) { notes.filter { it.parentId == id }.sortedBy { it.order } }
    val menuTitle = shownTitle.ifBlank { stringResource(if (note.type == "canvas") R.string.cv_untitled else R.string.untitled_page) }
    // Somebody's face was tapped, maybe in another view: their place comes into view once it is known.
    val target = people?.people?.find { it.id == shell.jump }?.caret?.path
    LaunchedEffect(target) { if (target != null) { jumps.emit(target); shell.jump = null } }
    LaunchedEffect(shell.jump) { if (shell.jump != null) { delay(4000); shell.jump = null } }

    val list = remember(id) { shell.lists.getOrPut(id) { LazyListState() } }
    val edge = if (isCompact()) 20.dp else 24.dp
    Scaffold(
        Modifier.fillMaxSize().sharedSurface("page-$id"),
        containerColor = if (beside) MaterialTheme.colorScheme.surfaceContainerLow else MaterialTheme.colorScheme.surface,
        contentWindowInsets = runsToTheEdge(),
        topBar = {
            TopAppBar(
                title = {
                    if (canvas) {
                        val rename = stringResource(R.string.rename)
                        val save = stringResource(R.string.save)
                        Text(
                            "${note.icon} $menuTitle".trim(),
                            if (canWrite) Modifier.clip(MaterialTheme.shapes.small).clickable(onClickLabel = rename) { shell.prompt = Prompt(rename, note.title, action = save) { shell.tasker.patch("note", id, mapOf("title" to JsonPrimitive(it.take(500)))) } }.padding(8.dp) else Modifier,
                            style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                },
                navigationIcon = {
                    if (!alone) Row {
                        MenuButton(onMenu)
                        if (beside && state.sideBefore()) PreviousButton()
                        IconButton(onBack) { Icon(if (beside) Icons.Rounded.Close else Icons.AutoMirrored.Rounded.ArrowBack, stringResource(if (beside) R.string.close else R.string.back)) }
                    }
                },
                actions = {
                    if (alone && canvas) Faces(drawing)
                    else if (alone) {
                        val here = people?.people.orEmpty()
                        val busy = whoWrites(here)
                        Faces(here.map { p -> PersonRow(p, p.id in busy, jump = p.caret?.let { c -> { jumps.tryEmit(c.path) } }) })
                    } else PeopleHere(state)
                    if (!canWrite) Small(stringResource(R.string.view_only), Modifier.padding(horizontal = 8.dp))
                    if (beside) IconButton({ shell.tasker.step { shell.tasker.setView(View.Notes); shell.tasker.openNote(id) } }) { Icon(Icons.Rounded.OpenInFull, stringResource(R.string.full_size)) }
                    if (state.account?.local != true) IconButton({ if (owns) shell.open(Layer.Share(id)) else copy(shell.tasker.api.shareLink(id)) }) { Icon(Icons.Rounded.Share, stringResource(if (owns) R.string.share_menu else R.string.copy_link)) }
                    IconButton({ shell.menu(menuTitle) { (if (canWrite && !alone) jobMenu(shell, state.boot?.notes?.find { it.id == id } ?: note, text) else emptyList()) + noteMenu(shell, id) { p, n, c -> addPage(shell, p?.id ?: n!!.projectId, n?.id, c) } } }) { Icon(Icons.Rounded.MoreVert, stringResource(R.string.more)) }
                },
                colors = if (beside) TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent) else TopAppBarDefaults.topAppBarColors(),
            )
        },
    ) { padding ->
        // The inset the content was not given: after the text, so that it can scroll clear of the gesture bar.
        val below = if (isCompact()) 0.dp else WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
        if (canvas) return@Scaffold CanvasPage(state, note, canWrite, Modifier.padding(padding).consumeWindowInsets(padding).fillMaxSize(), below) { drawing = it }
        Centred(720.dp, edge, Modifier.padding(padding).consumeWindowInsets(padding).imePadding()) { x -> PageEditor(
            source, services, Modifier.fillMaxSize(),
            PaddingValues(start = x, end = x, bottom = 120.dp + below),
            jumps = jumps, list = list, text = text, savesLinks = job == PageJob.Links,
            done = when { job == PageJob.Todo && !doneShown -> DoneEntries.Hidden; job == PageJob.Todo || job == PageJob.Links -> DoneEntries.Last; else -> DoneEntries.InPlace },
            header = {
                Column(Modifier.padding(bottom = 12.dp), Arrangement.spacedBy(4.dp)) {
                    if (!alone) Path(state, notes, note)
                    if (people?.full == true) Text(stringResource(R.string.page_full), color = MaterialTheme.colorScheme.error)
                    PageIcon(note, canWrite)
                    TitleField(note.title, menuTitle, canWrite, "page") { shell.tasker.patch("note", id, mapOf("title" to JsonPrimitive(it.take(500)))) }
                    Small(stringResource(R.string.edited_at, dateTime(note.updatedAt)))
                    JobBar(state, note, text, canWrite, doneShown) { doneShown = it }
                }
            },
            footer = {
                Column(Modifier.padding(top = 24.dp), Arrangement.spacedBy(4.dp)) {
                    if (kids.isNotEmpty() || canWrite) SectionTitle(stringResource(R.string.subpages))
                    for (k in kids) Row(
                        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).clickable { shell.tasker.openNote(k.id) }.heightIn(min = 48.dp).padding(horizontal = 12.dp),
                        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                    ) { Text(k.icon.ifEmpty { "📄" }); Text(k.title.ifBlank { stringResource(R.string.untitled_page) }) }
                    val sub = stringResource(R.string.add_subpage)
                    if (canWrite) TextButton({ askPage(shell, sub, note.projectId, id) }) { Icon(Icons.Rounded.Add, null); Spacer(Modifier.width(8.dp)); Text(sub) }
                }
            },
        ) }
    }
}

/** Without a live server the text is saved shortly after the last letter, and when the page is left. */
@Composable
private fun rememberText(note: Note, canWrite: Boolean): EditorSource {
    val shell = LocalShell.current
    val (shown, write) = rememberDraft(note.id, note.desc) { base, text -> shell.tasker.saveText("note", note.id, base, text) }
    return EditorSource.Markdown(shown, write, !canWrite)
}

@Composable
private fun Path(state: TaskerState, notes: List<Note>, note: Note) {
    val shell = LocalShell.current
    val p = state.ws?.project(note.projectId)
    Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(2.dp), Alignment.CenterVertically) {
        if (p != null) Crumb(p.name, { ProjectMark(p) }) { shell.tasker.step { shell.tasker.setView(View.Notes); shell.tasker.setScope(p.id) } }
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
            iconItems(PageIcons, note.icon, set)
        }
    }
    if (note.icon.isEmpty()) TextButton(open) { Text(stringResource(R.string.add_icon)) }
    else Text(note.icon, Modifier.clip(MaterialTheme.shapes.medium).clickable(onClickLabel = title, onClick = open).padding(8.dp), style = MaterialTheme.typography.displaySmall)
}

/** Stands in for the rail while that is hidden: it grows as the rail leaves, and the other way round. Pressed, the circle becomes a square. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun RowScope.MenuButton(onMenu: (() -> Unit)?) {
    var last by remember { mutableStateOf(onMenu) }
    if (onMenu != null) last = onMenu
    val motion = MaterialTheme.motionScheme
    AnimatedVisibility(
        onMenu != null,
        enter = expandHorizontally() + fadeIn() + scaleIn(motion.defaultSpatialSpec(), initialScale = .4f),
        exit = shrinkHorizontally() + fadeOut() + scaleOut(motion.fastSpatialSpec(), targetScale = .4f),
    ) {
        FilledTonalIconButton({ last?.invoke() }, IconButtonDefaults.shapes(), Modifier.padding(horizontal = 4.dp)) { Icon(Icons.Rounded.Menu, stringResource(R.string.menu_open)) }
    }
}
