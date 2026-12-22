package com.aiyu.tasker.editor

import androidx.annotation.StringRes
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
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

private val KINDS = listOf(
    BlockKind.Paragraph to R.string.editor_text, BlockKind.Heading1 to R.string.editor_heading1, BlockKind.Heading2 to R.string.editor_heading2,
    BlockKind.Heading3 to R.string.editor_heading3, BlockKind.Bullet to R.string.editor_list, BlockKind.Numbered to R.string.editor_numbered,
    BlockKind.Check to R.string.editor_todo, BlockKind.Question to R.string.editor_question, BlockKind.Quote to R.string.editor_quote, BlockKind.Code to R.string.editor_code_block,
)

/** Formatting, and above it what fits to `$…`, `§…` or `/…` before the caret. */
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
private val SLASH = Regex("""^/(\p{L}{0,20})$""")

@Composable
private fun Suggestions(state: EditorState, line: Line, services: EditorServices) {
    if (!state.selection.collapsed || line.type == "code_block") return
    val before = line.text.take(state.selection.end)
    val query = QUERY.find(before)
    val slash = SLASH.find(before)
    if (query != null) {
        val word = query.groupValues[3]
        val found = remember(word, state.doc) { services.searchRefs(word) }
        if (found.isEmpty()) return
        ChipRow {
            for (r in found.take(12)) SuggestionChip({
                state.act { d, c -> Edits.replace(d, c.path, c.offset - word.length - 1, c.offset, "").let { Edits.insertRef(it.doc, it.caret!!, r.ref) } }
            }, { Text("$${r.ref} ${r.title}", maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 220.dp)) })
        }
    } else if (slash != null) {
        val word = slash.groupValues[1]
        val length = slash.value.length
        val commands = inserts(state, services) + KINDS.drop(1).map { (k, label) -> Insert(stringResource(label), Icons.Rounded.Notes) { act { d, c -> Edits.setKind(d, c.path, k) } } }
        val found = commands.filter { it.label.contains(word, ignoreCase = true) }
        if (found.isEmpty()) return
        ChipRow {
            for (i in found) SuggestionChip({
                state.act { d, c -> Edits.replace(d, c.path, c.offset - length, c.offset, "") }
                i.run(state)
            }, { Text(i.label) })
        }
    }
}

@Composable
private fun ChipRow(content: @Composable RowScope.() -> Unit) =
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), content = content)

private class Insert(val label: String, val icon: ImageVector, val run: EditorState.() -> Unit)

@Composable
private fun inserts(state: EditorState, services: EditorServices): List<Insert> {
    val column1 = stringResource(R.string.editor_column1)
    val column2 = stringResource(R.string.editor_column2)
    return listOf(
        Insert(stringResource(R.string.editor_image), Icons.Rounded.Image) {
            val at = path?.let { Caret(it, selection.end) }
            // The picker takes the focus, and with it the caret.
            services.pickImage { src, alt -> act { d, c -> (at?.takeIf { a -> linesOf(d).any { it.path == a.path && it.text.length >= a.offset } } ?: c).let { Edits.insertImage(d, it, src, alt) } } }
        },
        Insert(stringResource(R.string.editor_table), Icons.Rounded.TableChart) { act { d, c -> Edits.insertTable(d, c.path, column1, column2) } },
        Insert(stringResource(R.string.editor_decision), Icons.Rounded.Gavel) { act { d, c -> Edits.insertDecision(d, c.path, LocalDate.now().format(DateTimeFormatter.ofPattern("dd.MM.yyyy"))) } },
        Insert(stringResource(R.string.editor_rule), Icons.Rounded.HorizontalRule) { act { d, c -> Edits.insertRule(d, c.path) } },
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
        for ((k, label) in KINDS) DropdownMenuItem(
            { Text(stringResource(label)) }, { close(); state.act { d, c -> Edits.setKind(d, c.path, k) } },
            trailingIcon = if (k == now) ({ Icon(Icons.Rounded.Check, null) }) else null,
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
