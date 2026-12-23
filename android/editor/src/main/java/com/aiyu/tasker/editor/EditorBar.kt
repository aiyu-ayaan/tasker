package com.aiyu.tasker.editor

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.text.*
import java.time.LocalDate
import java.time.format.DateTimeFormatter

private class Kind(val kind: BlockKind, @StringRes val label: Int, val icon: ImageVector, val hint: String, val words: String)
private val KINDS = listOf(
    Kind(BlockKind.Paragraph, R.string.editor_text, Icons.Rounded.Notes, "", "paragraph plain"),
    Kind(BlockKind.Heading1, R.string.editor_heading1, Icons.Rounded.Title, "#", "h1 title"),
    Kind(BlockKind.Heading2, R.string.editor_heading2, Icons.Rounded.Title, "##", "h2 subtitle"),
    Kind(BlockKind.Heading3, R.string.editor_heading3, Icons.Rounded.Title, "###", "h3"),
    Kind(BlockKind.Bullet, R.string.editor_list, Icons.AutoMirrored.Rounded.FormatListBulleted, "-", "points ul"),
    Kind(BlockKind.Numbered, R.string.editor_numbered, Icons.Rounded.FormatListNumbered, "1.", "ordered ol"),
    Kind(BlockKind.Check, R.string.editor_todo, Icons.Rounded.Checklist, "[ ]", "todo checklist checkbox tasks"),
    Kind(BlockKind.Question, R.string.editor_question, Icons.AutoMirrored.Rounded.HelpOutline, "?", "unclear"),
    Kind(BlockKind.Quote, R.string.editor_quote, Icons.Rounded.FormatQuote, ">", "cite blockquote"),
    Kind(BlockKind.Code, R.string.editor_code_block, Icons.Rounded.Code, "```", "snippet pre"),
)

/** Formatting, and above it what fits to `$…`, `§…`, `[[…` or `/…` before the caret. */
@Composable
internal fun EditorBar(state: EditorState, services: EditorServices, modifier: Modifier = Modifier) {
    val line = state.line ?: return
    Surface(modifier.widthIn(max = 720.dp).focusProperties { canFocus = false }, shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 3.dp) {
        Column {
            Suggestions(state, line, services)
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) { Tools(state, line, services) }
        }
    }
}

private val QUERY = Regex("""(^|[^A-Za-z0-9_${'$'}§])([${'$'}§])([^\s${'$'}§]{0,40})$""")
private val SLASH = Regex("""(?:^|\s)/((?:[\p{L}\d][\p{L}\d ]{0,20})?)$""")
private val PAGE = Regex("""(?:^|[^!])\[\[([^\[\]\n\uFFFC]{0,60})$""")

@Composable
private fun Suggestions(state: EditorState, line: Line, services: EditorServices) {
    var linking by remember { mutableStateOf<Caret?>(null) }
    linking?.let { at -> LinkDialog("", { linking = null }) { href -> if (href != null) state.act { d, c -> Edits.insertLink(d, at.takeIf { state.holds(d, it) } ?: c, href, href.removePrefix("https://")) } } }
    if (!state.selection.collapsed || line.type == "code_block") return
    val before = line.text.take(state.selection.end)
    val query = QUERY.find(before)
    val slash = SLASH.find(before)
    val page = PAGE.find(before)
    if (query != null) {
        val word = query.groupValues[3]
        val found = remember(word, state.doc) { services.searchRefs(word) }
        if (found.isEmpty()) return
        ChipRow {
            for (r in found.take(12)) SuggestionChip({
                state.act { d, c -> Edits.replace(d, c.path, c.offset - word.length - 1, c.offset, "").let { Edits.insertRef(it.doc, it.caret!!, r.ref) } }
            }, { Text("$${r.ref} ${r.title}", maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 220.dp)) })
        }
    } else if (page != null) {
        val word = page.groupValues[1]
        val found = remember(word, services) { services.searchPages(word) }
        val new = word.isNotBlank() && services.canCreatePage
        fun cut() = state.act { d, c -> Edits.replace(d, c.path, c.offset - word.length - 2, c.offset, "") }
        if (found.isNotEmpty() || new) Choices {
            for (p in found) Choice("${p.icon.ifEmpty { "📄" }} ${p.title}", null, p.where) { cut(); state.linkPage(p.id, p.title) }
            if (new) Choice(stringResource(R.string.editor_new_page, word.trim()), Icons.AutoMirrored.Rounded.NoteAdd, "") { cut(); linkText(word).let { t -> services.createPage(t) { state.linkPage(it, t) } } }
        }
    } else if (slash != null) {
        val word = slash.groupValues[1]
        val oneLine = line.frames.lastOrNull().let { it is Frame.Cell || it is Frame.Decision }
        val found = commands(state, line, slash.value.trim(), services) { linking = it }.filter { i ->
            (i.inline || !oneLine) && (word.isEmpty() || i.label.contains(word, ignoreCase = true) || i.words.split(' ').any { it.startsWith(word, ignoreCase = true) })
        }
        if (found.isEmpty()) return
        Choices {
            found.forEachIndexed { n, i ->
                if (i.group != found.getOrNull(n - 1)?.group) Text(stringResource(i.group), Modifier.padding(horizontal = 16.dp, vertical = 8.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                Choice(i.label, i.icon, i.hint) {
                    state.act { d, c -> Edits.replace(d, c.path, c.offset - word.length - 1, c.offset, "") }
                    i.run(state)
                }
            }
        }
    }
}

private fun EditorState.holds(d: DocNode, at: Caret) = linesOf(d).any { it.path == at.path && it.text.length >= at.offset }
private fun EditorState.linkPage(id: String, title: String) = act { d, c -> Edits.insertLink(d, c, pageHref(id), linkText(title)) }

/** The entries of a menu, above the formatting. */
@Composable
private fun Choices(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxWidth().heightIn(max = 264.dp).verticalScroll(rememberScrollState()).padding(vertical = 8.dp), content = content)

@Composable
private fun Choice(label: String, icon: ImageVector?, hint: String, run: () -> Unit) =
    Row(Modifier.fillMaxWidth().clickable(onClick = run).heightIn(min = 48.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        if (icon != null) Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(label, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (hint.isNotEmpty()) Text(hint, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium, maxLines = 1)
    }

@Composable
private fun ChipRow(content: @Composable RowScope.() -> Unit) =
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), content = content)

/** `words`: what else finds it. `inline`: also fits into a cell. */
private class Insert(
    val label: String, val icon: ImageVector, val words: String = "", val hint: String = "", val inline: Boolean = false,
    @StringRes val group: Int = R.string.editor_insert, val run: EditorState.() -> Unit,
)

/** Everything `/` offers. `typed`: the command as it stands in the line so far; `link` asks for an address. */
@Composable
private fun commands(state: EditorState, line: Line, typed: String, services: EditorServices, link: (Caret) -> Unit): List<Insert> {
    val into = R.string.editor_turn_into
    val block = R.string.editor_this_block
    val kinds = KINDS.map { k -> Insert(stringResource(k.label), k.icon, k.words, k.hint, group = into) { if (line.let(Edits::kindOf) != k.kind) act { d, c -> Edits.setKind(d, c.path, k.kind) } } }
    return kinds + listOf(
        Insert(stringResource(R.string.editor_toggle), Icons.AutoMirrored.Rounded.ArrowRight, "fold collapse details", OPEN, group = into) { act { d, c -> Edits.setToggle(d, c.path) } },
        Insert(stringResource(R.string.editor_callout), Icons.Rounded.Lightbulb, "info tip warning box", CALLOUT, group = into) { act { d, c -> Edits.setCallout(d, c.path) } },
        Insert(stringResource(R.string.editor_page_link), Icons.AutoMirrored.Rounded.Article, "page link mention", "[[", true) { put("[[") },
    ) + listOfNotNull(
        Insert(stringResource(R.string.editor_subpage), Icons.AutoMirrored.Rounded.NoteAdd, "page note", inline = true) {
            services.createPage("") { id -> linkPage(id, services.page(id)?.title ?: "…"); services.openUrl(pageHref(id)) }
        }.takeIf { services.canCreatePage },
    ) + listOf(
        Insert(stringResource(R.string.editor_task_link), Icons.Rounded.AlternateEmail, "mention reference", "$", true) { put("$") },
        Insert(stringResource(R.string.editor_web_link), Icons.Rounded.Link, "url bookmark embed", inline = true) { path?.let { link(Caret(it, selection.end)) } },
        Insert(stringResource(R.string.editor_today), Icons.Rounded.Today, "date now", inline = true) { put(today() + " ") },
    ) + inserts(state, services) + listOfNotNull(
        Insert(stringResource(R.string.editor_line_to_task), Icons.Rounded.AddTask, "create", group = block) {
            val at = path
            val text = this.line?.text?.trimEnd().orEmpty()
            if (at != null && text.isNotEmpty()) services.createTask(text) { ref -> linkTask(at, 0, text.length, ref) }
        }.takeIf { services.canCreateTask && line.text.trim() != typed },
        Insert(stringResource(R.string.editor_duplicate), Icons.Rounded.ContentCopy, "copy", group = block) { act(op = Edits::duplicateBlock) },
        Insert(stringResource(R.string.editor_up), Icons.Rounded.ArrowUpward, "", group = block) { act { d, c -> Edits.moveBlock(d, c.path, -1) } },
        Insert(stringResource(R.string.editor_down), Icons.Rounded.ArrowDownward, "", group = block) { act { d, c -> Edits.moveBlock(d, c.path, 1) } },
        Insert(stringResource(R.string.editor_delete), Icons.Rounded.Delete, "remove", group = block) { act { d, c -> Edits.removeBlock(d, c.path) } },
    )
}

private fun EditorState.put(text: String) = act { d, c -> Edits.replace(d, c.path, c.offset, c.offset, text) }
private fun today(): String = LocalDate.now().format(DateTimeFormatter.ofPattern("dd.MM.yyyy"))

@Composable
private fun inserts(state: EditorState, services: EditorServices): List<Insert> {
    val column1 = stringResource(R.string.editor_column1)
    val column2 = stringResource(R.string.editor_column2)
    return listOf(
        Insert(stringResource(R.string.editor_image), Icons.Rounded.Image, "image photo upload media") {
            val at = path?.let { Caret(it, selection.end) }
            // The picker takes the focus, and with it the caret.
            services.pickImage { src, alt -> act { d, c -> (at?.takeIf { a -> linesOf(d).any { it.path == a.path && it.text.length >= a.offset } } ?: c).let { Edits.insertImage(d, it, src, alt) } } }
        },
        Insert(stringResource(R.string.editor_table), Icons.Rounded.TableChart, "columns rows") { act { d, c -> Edits.insertTable(d, c.path, column1, column2) } },
        Insert(stringResource(R.string.editor_decision), Icons.Rounded.Gavel) { act { d, c -> Edits.insertDecision(d, c.path, today()) } },
        Insert(stringResource(R.string.editor_rule), Icons.Rounded.HorizontalRule, "divider separator hr", "---") { act { d, c -> Edits.insertRule(d, c.path) } },
        Insert(stringResource(R.string.editor_toc), Icons.Rounded.Toc, "toc outline") { act { d, c -> Edits.insertToc(d, c.path) } },
    ) + services.drawings().map { Insert(stringResource(R.string.editor_drawing, it), Icons.Rounded.Draw) { act { d, c -> Edits.insertEmbed(d, c.path, "zeichnung", it) } } } +
        services.catalogs().map { Insert(stringResource(R.string.editor_catalog, it), Icons.Rounded.GridOn) { act { d, c -> Edits.insertEmbed(d, c.path, "katalog", it) } } }
}

@Composable
private fun Tools(state: EditorState, line: Line, services: EditorServices) {
    val focus = LocalFocusManager.current
    val cell = line.frames.lastOrNull() is Frame.Cell
    val plain = cell || line.frames.lastOrNull() is Frame.Decision
    var linking by remember { mutableStateOf(false) }

    if (!plain) Menu(R.string.editor_kind, Icons.Rounded.FormatSize) { close ->
        val now = Edits.kindOf(line)
        for (k in KINDS) DropdownMenuItem(
            { Text(stringResource(k.label)) }, { close(); state.act { d, c -> Edits.setKind(d, c.path, k.kind) } },
            trailingIcon = if (k.kind == now) ({ Icon(Icons.Rounded.Check, null) }) else null,
        )
    }
    if (line.type != "code_block") {
        Toggle(R.string.editor_bold, Icons.Rounded.FormatBold, state.has("strong")) { state.mark("strong") }
        Toggle(R.string.editor_italic, Icons.Rounded.FormatItalic, state.has("em")) { state.mark("em") }
        Toggle(R.string.editor_strike, Icons.Rounded.StrikethroughS, state.has("strike")) { state.mark("strike") }
        Toggle(R.string.editor_code, Icons.Rounded.Code, state.has("code")) { state.mark("code") }
        val linked = state.has("link")
        if (linked || !state.selection.collapsed) Toggle(R.string.editor_link, Icons.Rounded.Link, linked) { linking = true }
        Tool(R.string.editor_reference, Icons.Rounded.AlternateEmail) { state.act { d, c -> Edits.replace(d, c.path, c.offset, c.offset, "$") } }
        if (services.canCreateTask && !state.selection.collapsed) Tool(R.string.editor_make_task, Icons.Rounded.AddTask) {
            val s = state.selection
            services.createTask(line.text.substring(s.start, s.end)) { ref -> state.linkTask(line.path, s.start, s.end, ref) }
        }
    }
    if (!plain) {
        Toggle(R.string.editor_todo, Icons.Rounded.Checklist, Edits.kindOf(line) == BlockKind.Check) { state.act { d, c -> Edits.setKind(d, c.path, BlockKind.Check) } }
        if (Edits.canOutdent(state.doc, line.path)) {
            Tool(R.string.editor_outdent, Icons.AutoMirrored.Rounded.FormatIndentDecrease) { state.act(op = Edits::outdent) }
            Tool(R.string.editor_indent, Icons.AutoMirrored.Rounded.FormatIndentIncrease, Edits.canIndent(state.doc, line.path)) { state.act(op = Edits::indent) }
        }
        Menu(R.string.editor_insert, Icons.Rounded.Add) { close ->
            for (i in inserts(state, services)) DropdownMenuItem({ Text(i.label) }, { close(); i.run(state) }, leadingIcon = { Icon(i.icon, null) })
        }
    }
    if (cell) Menu(R.string.editor_table, Icons.Rounded.TableChart) { close ->
        val ops = listOf<Pair<Int, (DocNode, List<Int>) -> Edited>>(
            R.string.editor_row_add to Edits::addRow, R.string.editor_row_remove to Edits::removeRow,
            R.string.editor_column_add to Edits::addColumn, R.string.editor_column_remove to Edits::removeColumn,
        )
        for ((label, op) in ops) DropdownMenuItem({ Text(stringResource(label)) }, { close(); state.act { d, c -> op(d, c.path) } })
    }
    Menu(R.string.editor_block, Icons.Rounded.MoreVert) { close ->
        DropdownMenuItem({ Text(stringResource(R.string.editor_up)) }, { close(); state.act { d, c -> Edits.moveBlock(d, c.path, -1) } }, leadingIcon = { Icon(Icons.Rounded.ArrowUpward, null) })
        DropdownMenuItem({ Text(stringResource(R.string.editor_down)) }, { close(); state.act { d, c -> Edits.moveBlock(d, c.path, 1) } }, leadingIcon = { Icon(Icons.Rounded.ArrowDownward, null) })
        DropdownMenuItem({ Text(stringResource(R.string.editor_delete)) }, { close(); state.act { d, c -> Edits.removeBlock(d, c.path) } }, leadingIcon = { Icon(Icons.Rounded.Delete, null) })
    }
    Tool(R.string.editor_undo, Icons.AutoMirrored.Rounded.Undo) { state.undo() }
    Tool(R.string.editor_redo, Icons.AutoMirrored.Rounded.Redo) { state.redo() }
    Tool(R.string.editor_done, Icons.Rounded.KeyboardHide) { focus.clearFocus() }

    if (linking) LinkDialog(line.spans.find { it.type == "link" && state.selection.end in it.from..it.to }?.text("href").orEmpty(), { linking = false }) { state.link(it) }
}

@Composable
private fun LinkDialog(now: String, close: () -> Unit, set: (String?) -> Unit) {
    var address by remember { mutableStateOf(now) }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(stringResource(R.string.editor_link)) },
        text = { OutlinedTextField(address, { address = it }, label = { Text(stringResource(R.string.editor_link_address)) }, singleLine = true) },
        confirmButton = {
            Button({
                val a = address.trim()
                set(if (Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:|^/").containsMatchIn(a)) a else "https://$a")
                close()
            }, enabled = address.isNotBlank()) { Text(stringResource(R.string.editor_link_set)) }
        },
        dismissButton = {
            if (now.isNotEmpty()) TextButton({ set(null); close() }) { Text(stringResource(R.string.editor_link_remove)) }
            else TextButton(close) { Text(stringResource(R.string.editor_cancel)) }
        },
    )
}

@Composable
private fun Tool(@StringRes label: Int, icon: ImageVector, enabled: Boolean = true, run: () -> Unit) =
    IconButton(run, enabled = enabled) { Icon(icon, stringResource(label)) }

@Composable
private fun Toggle(@StringRes label: Int, icon: ImageVector, on: Boolean, run: () -> Unit) =
    FilledIconToggleButton(on, { run() }, shapes = IconButtonDefaults.toggleableShapes(), colors = IconButtonDefaults.filledIconToggleButtonColors(containerColor = androidx.compose.ui.graphics.Color.Transparent)) { Icon(icon, stringResource(label)) }

@Composable
private fun Menu(@StringRes label: Int, icon: ImageVector, items: @Composable ColumnScope.(close: () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Tool(label, icon) { open = true }
        // Without the focus, so that the keyboard stays.
        DropdownMenu(open, { open = false }, properties = androidx.compose.ui.window.PopupProperties(focusable = false)) { items { open = false } }
    }
}
