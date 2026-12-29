package com.aiyu.tasker.editor

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.logic.TermFinder
import com.aiyu.tasker.engine.logic.doneLast
import com.aiyu.tasker.engine.text.serializeMarkdown
import com.aiyu.tasker.engine.text.Frame
import com.aiyu.tasker.engine.text.Line
import com.aiyu.tasker.engine.text.shownLines
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R as UiR
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch

/** What stands below each other: a line, or a whole table. */
internal sealed interface Block {
    val lines: List<Line>
    data class One(val line: Line) : Block { override val lines get() = listOf(line) }
    data class Table(override val lines: List<Line>) : Block
}

internal fun blocksOf(lines: List<Line>): List<Block> {
    val out = mutableListOf<Block>()
    for (l in lines) {
        val table = (l.frames.lastOrNull() as? Frame.Cell)?.path
        val last = out.lastOrNull()
        if (table == null) out += Block.One(l)
        else if (last is Block.Table && (last.lines[0].frames.last() as Frame.Cell).path == table) out[out.lastIndex] = Block.Table(last.lines + l)
        else out += Block.Table(listOf(l))
    }
    return out
}

/** The text of a page for what stands around the editor: read as Markdown, and changed as such. */
@Stable
class PageText {
    var md by mutableStateOf<String?>(null)
        internal set
    internal var change: ((String) -> String) -> Unit = {}
    fun edit(change: (String) -> String) = this.change(change)
}

/** Where the done entries of checklists show. */
enum class DoneEntries { InPlace, Last, Hidden }

/** Who cannot write cannot open a toggle either, so there everything shows. */
@Composable
private fun rememberBlocks(state: EditorState, done: DoneEntries = DoneEntries.InPlace): List<Block> =
    remember(state.lines, state.writable, done) {
        val lines = if (state.writable) shownLines(state.lines) else state.lines
        val sorted = if (done == DoneEntries.InPlace) lines else doneLast(lines, done == DoneEntries.Hidden)
        state.order = sorted.map { it.path }.takeIf { done != DoneEntries.InPlace }
        blocksOf(sorted)
    }

@Composable
private fun rememberEditor(source: EditorSource, services: EditorServices): EditorState {
    val key = if (source is EditorSource.Live) source.page else null
    val state = remember(key) { EditorState().apply { page = key } }
    when (source) {
        is EditorSource.Live -> {
            state.editable = true
            val live by source.page.state.collectAsStateWithLifecycle()
            // Not in an effect: the text must be there with the first frame.
            remember(live) { state.absorb(live) }
        }
        is EditorSource.Markdown -> {
            state.onMarkdown = source.onChange
            state.writable = !source.readOnly
            state.editable = !source.readOnly
            remember(source.text) { state.load(source.text) }
        }
    }
    val finder = remember(services.terms) { TermFinder(services.terms.map { it.term }) }
    remember(finder, state.lines) { state.hits = finder.page(state.lines) }
    LaunchedEffect(state.behind, state.typedAt) { if (state.behind) { delay(PAUSE_MS); state.catchUp() } }
    return state
}

/**
 * A text that is saved shortly after the last letter, and at once when it is left. Answers with what to show and with what
 * takes a change. `save` gets the text the writing began with, and the new one.
 */
@Composable
fun rememberDraft(key: String, text: String, save: (base: String, text: String) -> Unit): Pair<String, (String) -> Unit> = key(key) {
    var draft by remember { mutableStateOf<String?>(null) }
    // Not a state: only the next save asks for it.
    val base = remember { arrayOf(text) }
    if (draft == null) base[0] = text
    val store = remember {
        {
            draft?.let {
                save(base[0], it)
                // Until the merged text is on the screen, one still writes in this one.
                base[0] = it
                draft = null
            }
            Unit
        }
    }
    LaunchedEffect(draft) { if (draft != null) { delay(900); store() } }
    DisposableEffect(Unit) { onDispose(store) }
    (draft ?: text) to { draft = it }
}

/** A page that fills the screen, with its own bar for formatting above the keyboard. */
@Composable
fun PageEditor(
    source: EditorSource,
    services: EditorServices,
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues = PaddingValues(),
    header: (@Composable () -> Unit)? = null,
    footer: (@Composable () -> Unit)? = null,
    /** Lines to bring into view, as paths. */
    jumps: Flow<List<Int>> = emptyFlow(),
    list: LazyListState = rememberLazyListState(),
    text: PageText? = null,
    done: DoneEntries = DoneEntries.InPlace,
    /** Addresses that are pasted become entries of the list of links. */
    savesLinks: Boolean = false,
) {
    val state = rememberEditor(source, services)
    SideEffect { state.savesLinks = savesLinks; text?.change = state::edit }
    val arrived = source !is EditorSource.Live || source.page.state.collectAsStateWithLifecycle().value.doc != null
    if (text != null) LaunchedEffect(state, state.lines, arrived) { if (arrived) { if (text.md != null) delay(PAUSE_MS); text.md = serializeMarkdown(state.doc) } }
    val blocks = rememberBlocks(state, done)
    val before = if (header != null) 1 else 0
    val scope = rememberCoroutineScope()
    state.scrollTo = { to -> blocks.indexOfFirst { b -> b.lines[0].path == to }.takeIf { it >= 0 }?.let { scope.launch { list.animateScrollToItem(it + before) } } }
    val shown by rememberUpdatedState(blocks)
    LaunchedEffect(jumps) {
        jumps.collect { to ->
            // The nearest one above, if the line itself is folded away in a toggle.
            val at = shown.indexOfFirst { b -> b.lines.any { it.path == to } }.takeIf { it >= 0 } ?: shown.indexOfLast { b -> comesBefore(b.lines[0].path, to) }
            if (at >= 0) list.animateScrollToItem(at + before)
        }
    }
    LaunchedEffect(state.focusCall) {
        val at = blocks.indexOfFirst { b -> b.lines.any { it.path == state.path } }
        // Only what is on the screen can take the focus.
        if (at >= 0 && list.layoutInfo.visibleItemsInfo.none { it.index == at + before }) list.scrollToItem(at + before)
    }
    Box(modifier.imePadding()) {
        LazyColumn(state = list, contentPadding = contentPadding, modifier = Modifier.fillMaxSize()) {
            if (header != null) item(key = "header") { header() }
            itemsIndexed(blocks, key = { _, b -> b.lines[0].path.joinToString(".") }) { i, b -> BlockRow(b, blocks.getOrNull(i - 1), blocks.getOrNull(i + 1), state, services) }
            if (footer != null) item(key = "footer") { footer() }
            item(key = "room") { Spacer(Modifier.height(if (state.writable) 120.dp else 24.dp)) }
        }
        Transfer(services, Modifier.align(Alignment.TopCenter))
        Questions(state, services)
        if (state.writable && state.path != null) EditorBar(state, services, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(8.dp))
    }
}

/** The sheet of the AI, for the editor in which one writes this text: a copy that is only read shows none. */
@Composable
private fun Questions(state: EditorState, services: EditorServices) {
    val id = services.textId ?: return
    val questions = LocalShell.current.ai
    val asking = state.asking
    SideEffect { if (asking != null) { questions.open(id, asking); state.asking = null } }
    if (state.editable) questions[id]?.let { q -> key(q) { AskAi(state, q, services) { questions.close(id) } } }
}

private fun comesBefore(a: List<Int>, b: List<Int>): Boolean = a.zip(b).firstOrNull { (x, y) -> x != y }?.let { (x, y) -> x < y } ?: (a.size <= b.size)

/** A file on its way up or down. */
@Composable
private fun Transfer(services: EditorServices, modifier: Modifier) {
    val now = services.transfer ?: return
    val label = stringResource(R.string.editor_transfer)
    val bar = modifier.fillMaxWidth().semantics { contentDescription = label }
    if (now < 0) LinearWavyProgressIndicator(bar) else LinearWavyProgressIndicator({ now }, bar)
}

/** The same editor as part of something that scrolls already. */
@Composable
fun MarkdownField(
    text: String,
    onChange: (String) -> Unit,
    services: EditorServices,
    readOnly: Boolean,
    placeholder: String,
    modifier: Modifier = Modifier,
) = TextField(EditorSource.Markdown(text, onChange, readOnly), services, placeholder, modifier)

/** The page with this id as several people write in it, while this is on the screen. null without a live server. */
@Composable
fun rememberLivePage(id: String, live: Boolean): LivePage? {
    val tasker = LocalShell.current.tasker
    // What the server does not have yet has no room: it is joined once it is there.
    // Nor has a page a text here that was never opened, while there is no connection: it is written in like without a live server.
    val join = live && !tasker.state.collectAsStateWithLifecycle().value.unsent(id) && tasker.joinable(id)
    var page by remember(id, join) { mutableStateOf<LivePage?>(null) }
    DisposableEffect(id, join) {
        page = if (join) tasker.joinPage(id) else null
        onDispose { page?.leave() }
    }
    return page
}

/** A description: written together with a live server, otherwise saved with `save` as [rememberDraft] says. */
@Composable
fun DescriptionField(id: String, text: String, live: Boolean, services: EditorServices, readOnly: Boolean, placeholder: String, modifier: Modifier = Modifier, save: (base: String, text: String) -> Unit) {
    val page = rememberLivePage(id, live)
    if (page == null) {
        // With the live server the text is its own to keep: nobody writes before it has the thing.
        if (live && LocalShell.current.tasker.state.collectAsStateWithLifecycle().value.unsent(id)) return MarkdownField(text, {}, services, true, placeholder, modifier)
        val (shown, write) = rememberDraft(id, text, save)
        return key(id) { MarkdownField(shown, write, services, readOnly, placeholder, modifier) }
    }
    val now by page.state.collectAsStateWithLifecycle()
    // Until the live text has arrived, what was last stored.
    if (now.doc == null) return MarkdownField(text, {}, services, true, placeholder, modifier)
    val shell = LocalShell.current
    LaunchedEffect(shell.jump) { if (shell.jump != null) { delay(4000); shell.jump = null } }
    if (now.full) Text(stringResource(UiR.string.page_full), color = MaterialTheme.colorScheme.error)
    TextField(EditorSource.Live(page), services, placeholder, modifier)
}

@Composable
private fun TextField(source: EditorSource, services: EditorServices, placeholder: String, modifier: Modifier) {
    val state = rememberEditor(source, services)
    val readOnly = !state.writable
    val blocks = rememberBlocks(state)
    // A title that is still being written is saved when it is left, and the AI goes by it.
    val focus = LocalFocusManager.current
    Column(modifier) {
        blocks.forEachIndexed { i, b ->
            // The empty line at the end is only there for writing.
            if (readOnly && i > 0 && i == blocks.lastIndex && b is Block.One && b.line.text.isEmpty()) return@forEachIndexed
            key(b.lines[0].path) { BlockRow(b, blocks.getOrNull(i - 1), blocks.getOrNull(i + 1), state, services, placeholder.takeIf { blocks.size == 1 }) }
        }
        Transfer(services, Modifier.padding(top = 8.dp))
        Questions(state, services)
        if (state.writable && state.path != null) EditorBar(state, services, Modifier.padding(top = 8.dp))
        else if (state.writable && services.canAskAi) TextButton({ focus.clearFocus(); state.ask() }) {
            Icon(Icons.Rounded.AutoAwesome, null, Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(if (state.isEmpty && services.aiTitle != null) R.string.ai_describe else R.string.ai_ask))
        }
    }
}
