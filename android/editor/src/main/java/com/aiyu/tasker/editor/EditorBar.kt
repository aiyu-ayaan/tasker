package com.aiyu.tasker.editor

import com.aiyu.tasker.ui.parts.dialogBack
import androidx.annotation.StringRes
import android.content.ClipboardManager
import android.content.ClipData
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.model.isPicture
import com.aiyu.tasker.engine.text.*
import com.aiyu.tasker.ui.theme.noteColour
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
        if (state.range != null) SelectionBar(state) else Column {
            Suggestions(state, line, services)
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) { Tools(state, line, services) }
        }
    }
}

private val QUERY = Regex("""(^|[^A-Za-z0-9_${'$'}§])([${'$'}§])([^\s${'$'}§]{0,40})$""")
private val SLASH = Regex("""(?:^|\s)/((?:[\p{L}\d][\p{L}\d ]{0,20})?)$""")
private val PERSON = Regex("""(?:^|\s)@((?:[\p{L}\d][\p{L}\d ._-]{0,30})?)$""")
private val PAGE = Regex("""(?:^|[^!])\[\[([^\[\]\n\uFFFC]{0,60})$""")

@Composable
private fun Suggestions(state: EditorState, line: Line, services: EditorServices) {
    // A dialog takes the focus, and with it the caret.
    var ask by remember { mutableStateOf<Ask?>(null) }
    ask?.let { a ->
        when (a.what) {
            Ask.What.Link -> LinkDialog("", { ask = null }) { href -> if (href != null) a.then { d, c -> Edits.insertLink(d, c, href, href.removePrefix("https://")) } }
            Ask.What.Equation -> EquationDialog({ ask = null }) { tex -> a.then { d, c -> Edits.insertMath(d, c, tex) } }
            Ask.What.Button -> ButtonDialog(services.canCreatePage, { ask = null }) { label, href ->
                a.then { d, c -> if (c.path.size == 1 && linesOf(d).first { it.path == c.path }.let { it.type == "paragraph" && it.text.isEmpty() }) Edits.insertLinkBlock(d, c.path, href, label) else Edits.insertLink(d, c, href, label) }
            }
        }
    }
    if (!state.selection.collapsed || line.type == "code_block" || line.math.any { state.selection.end in it.from..it.to }) return
    val before = line.text.take(state.selection.end)
    val query = QUERY.find(before)
    val slash = SLASH.find(before)
    val page = PAGE.find(before)
    val person = PERSON.find(before)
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
    } else if (person != null) {
        val word = person.groupValues[1]
        val people = services.searchPeople(word)
        val pages = remember(word, services) { services.searchPages(word) }.take(5)
        val days = listOf(stringResource(R.string.editor_day_today) to day(0), stringResource(R.string.editor_day_tomorrow) to day(1)).filter { it.first.contains(word.trim(), ignoreCase = true) }
        fun cut() = state.act { d, c -> Edits.replace(d, c.path, c.offset - word.length - 1, c.offset, "") }
        if (people.isNotEmpty() || pages.isNotEmpty() || days.isNotEmpty()) Choices {
            for (p in people) Choice("${p.avatar.takeUnless(::isPicture)?.ifEmpty { null } ?: "🙂"} ${p.name}", null, "") { cut(); state.act { d, c -> Edits.insertLink(d, c, personHref(p.id), "@" + linkText(p.name)) } }
            for ((name, date) in days) Choice(name, Icons.Rounded.Today, date) { cut(); state.put("$date ") }
            for (p in pages) Choice("${p.icon.ifEmpty { "📄" }} ${p.title}", null, p.where) { cut(); state.linkPage(p.id, p.title) }
        }
    } else if (slash != null) {
        val word = slash.groupValues[1]
        val oneLine = line.frames.lastOrNull().let { it is Frame.Cell || it is Frame.Decision }
        val found = commands(state, line, slash.value.trim(), services) { ask = Ask(it, state.later()) }.filter { i ->
            (i.inline || !oneLine) && " ${i.label} ${i.words}".contains(" $word", ignoreCase = true)
        }
        if (found.isEmpty()) return
        Choices {
            found.forEachIndexed { n, i ->
                if (i.group != found.getOrNull(n - 1)?.group) Text(stringResource(i.group), Modifier.padding(horizontal = 16.dp, vertical = 8.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                Choice(i.label, i.icon, i.hint, i.tint) {
                    state.act { d, c -> Edits.replace(d, c.path, c.offset - word.length - 1, c.offset, "") }
                    i.run(state)
                }
            }
        }
    }
}

/** Something to ask for before it can be put where the caret is. */
private class Ask(val what: What, val then: ((DocNode, Caret) -> Edited) -> Unit) { enum class What { Link, Equation, Button } }

private fun EditorState.linkPage(id: String, title: String) = act { d, c -> Edits.insertLink(d, c, pageHref(id), linkText(title)) }

/** The entries of a menu, above the formatting. */
@Composable
private fun Choices(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxWidth().heightIn(max = 264.dp).verticalScroll(rememberScrollState()).padding(vertical = 8.dp), content = content)

@Composable
private fun Choice(label: String, icon: ImageVector?, hint: String, tint: Color? = null, run: () -> Unit) =
    Row(Modifier.fillMaxWidth().clickable(onClick = run).heightIn(min = 48.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        if (icon != null) Icon(icon, null, tint = tint ?: MaterialTheme.colorScheme.onSurfaceVariant)
        Text(label, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (hint.isNotEmpty()) Text(hint, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium, maxLines = 1)
    }

@Composable
private fun ChipRow(content: @Composable RowScope.() -> Unit) =
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), content = content)

/** `words`: what else finds it. `inline`: also fits into a cell. */
private class Insert(
    val label: String, val icon: ImageVector, val words: String = "", val hint: String = "", val inline: Boolean = false,
    @StringRes val group: Int = R.string.editor_insert, val tint: Color? = null, val run: EditorState.() -> Unit,
)

/** Everything `/` offers. `typed`: the command as it stands in the line so far; `ask` opens a dialog first. */
@Composable
private fun commands(state: EditorState, line: Line, typed: String, services: EditorServices, ask: (Ask.What) -> Unit): List<Insert> {
    val into = R.string.editor_turn_into
    val block = R.string.editor_this_block
    val kinds = KINDS.map { k -> Insert(stringResource(k.label), k.icon, k.words, k.hint, group = into) { if (line.let(Edits::kindOf) != k.kind) act { d, c -> Edits.setKind(d, c.path, k.kind) } } }
    val ai = Insert(stringResource(R.string.ai_ask), Icons.Rounded.AutoAwesome, "ai write continue summarize outline", group = R.string.ai_group) { ask() }.takeIf { services.canAskAi }
    return listOfNotNull(ai) + kinds + listOf(
        Insert(stringResource(R.string.editor_toggle), Icons.AutoMirrored.Rounded.ArrowRight, "fold collapse details", OPEN, group = into) { act { d, c -> Edits.setToggle(d, c.path) } },
        Insert(stringResource(R.string.editor_callout), Icons.Rounded.Lightbulb, "info tip warning box", CALLOUT, group = into) { act { d, c -> Edits.setCallout(d, c.path) } },
        Insert(stringResource(R.string.editor_page_link), Icons.AutoMirrored.Rounded.Article, "page link mention", "[[", true) { put("[[") },
    ) + listOfNotNull(
        Insert(stringResource(R.string.editor_subpage), Icons.AutoMirrored.Rounded.NoteAdd, "page subpage note new", inline = true) {
            services.createPage("") { id -> linkPage(id, services.page(id)?.title ?: "…"); services.openUrl(pageHref(id)) }
        }.takeIf { services.canCreatePage },
    ) + listOf(
        Insert(stringResource(R.string.editor_task_link), Icons.Rounded.AlternateEmail, "mention reference", "$", true) { put("$") },
        Insert(stringResource(R.string.editor_web_link), Icons.Rounded.Link, "url bookmark embed", inline = true) { ask(Ask.What.Link) },
        Insert(stringResource(R.string.editor_today), Icons.Rounded.Today, "date now", inline = true) { put(day(0) + " ") },
        Insert(stringResource(R.string.editor_mention), Icons.Rounded.Person, "person people name", "@", true) { put("@") },
        Insert(stringResource(R.string.editor_equation_inline), Icons.Rounded.Functions, "math formula tex latex", inline = true) { ask(Ask.What.Equation) },
        Insert(stringResource(R.string.editor_button), Icons.Rounded.SmartButton, "action", inline = true) { ask(Ask.What.Button) },
    ) + inserts(services) + listOfNotNull(
        Insert(stringResource(R.string.editor_line_to_task), Icons.Rounded.AddTask, "create", group = block) {
            val at = path
            val text = this.line?.text?.trimEnd().orEmpty()
            if (at != null && text.isNotEmpty()) services.createTask(text) { ref -> linkTask(at, 0, text.length, ref, text) }
        }.takeIf { services.canCreateTask && line.text.trim() != typed },
        Insert(stringResource(R.string.editor_duplicate), Icons.Rounded.ContentCopy, "copy", group = block) { act(op = Edits::duplicateBlock) },
        Insert(stringResource(R.string.editor_up), Icons.Rounded.ArrowUpward, "", group = block) { act { d, c -> Edits.moveBlock(d, c.path, -1) } },
        Insert(stringResource(R.string.editor_down), Icons.Rounded.ArrowDownward, "", group = block) { act { d, c -> Edits.moveBlock(d, c.path, 1) } },
        Insert(stringResource(R.string.editor_delete), Icons.Rounded.Delete, "remove", group = block) { act { d, c -> Edits.removeBlock(d, c.path) } },
    ) + colours().map { (name, colour, tint) -> Insert(name, if (colour?.back == true) Icons.Rounded.FormatColorFill else Icons.Rounded.FormatColorText, "color colour", inline = true, group = R.string.editor_colour, tint = tint) { colour(colour) } }
}

/** Every colour with its name, first the ordinary one. */
@Composable
private fun colours(): List<Triple<String, Colour?, Color?>> {
    val dark = MaterialTheme.colorScheme.surface.luminance() < .5f
    val names = stringArrayResource(R.array.editor_colours)
    return listOf(Triple(stringResource(R.string.editor_colour_default), null, null)) + listOf(false, true).flatMap { back ->
        COLOURS.mapIndexed { i, c -> Triple(if (back) stringResource(R.string.editor_colour_back, names[i]) else names[i], Colour(c, back), noteColour(c, false, dark)) }
    }
}

private fun EditorState.put(text: String) = act { d, c -> Edits.replace(d, c.path, c.offset, c.offset, text) }
private fun day(ahead: Long): String = LocalDate.now().plusDays(ahead).format(DateTimeFormatter.ofPattern("dd.MM.yyyy"))

@Composable
private fun inserts(services: EditorServices): List<Insert> {
    val column1 = stringResource(R.string.editor_column1)
    val column2 = stringResource(R.string.editor_column2)
    return listOf(
        Insert(stringResource(R.string.editor_image), Icons.Rounded.Image, "image photo upload media") {
            val then = later()
            services.pickImage { src, alt -> then { d, c -> Edits.insertImage(d, c, src, alt) } }
        },
        Insert(stringResource(R.string.editor_file), Icons.Rounded.AttachFile, "upload attachment video audio pdf media") {
            val then = later()
            services.pickFile { href, name -> then { d, c -> Edits.insertLinkBlock(d, c.path, href, name) } }
        },
        Insert(stringResource(R.string.editor_table), Icons.Rounded.TableChart, "columns rows") { act { d, c -> Edits.insertTable(d, c.path, column1, column2) } },
        Insert(stringResource(R.string.editor_decision), Icons.Rounded.Gavel) { act { d, c -> Edits.insertDecision(d, c.path, day(0)) } },
        Insert(stringResource(R.string.editor_rule), Icons.Rounded.HorizontalRule, "divider separator hr", "---") { act { d, c -> Edits.insertRule(d, c.path) } },
        Insert(stringResource(R.string.editor_toc), Icons.Rounded.Toc, "toc outline") { act { d, c -> Edits.insertToc(d, c.path) } },
        Insert(stringResource(R.string.editor_diagram), Icons.Rounded.AccountTree, "mermaid flowchart architecture sequence") { act { d, c -> Edits.insertCodeBlock(d, c.path, DIAGRAM, "flowchart TD\n  start([Start]) --> done([Done])") } },
        Insert(stringResource(R.string.editor_equation), Icons.Rounded.Functions, "math formula tex latex") { act { d, c -> Edits.insertMathBlock(d, c.path) } },
    ) + (2..4).map { n -> Insert(pluralStringResource(R.plurals.editor_columns, n, n), Icons.Rounded.ViewColumn, "columns layout") { act { d, c -> Edits.insertColumns(d, c.path, n) } } } + listOfNotNull(
        Insert(stringResource(R.string.editor_synced), Icons.Rounded.Sync, "page embed mirror", SYNCED) {
            val then = later()
            services.pickPage { p -> then { d, c -> Edits.insertLinkBlock(d, c.path, pageHref(p.id), "$SYNCED ${linkText(p.title)}") } }
        },
        Insert(stringResource(R.string.editor_database), Icons.Rounded.GridOn, "catalog database table enemies list") {
            val then = later()
            services.createCatalog { name -> then { d, c -> Edits.insertEmbed(d, c.path, "katalog", name) } }
        }.takeIf { services.canUpload },
        Insert(stringResource(R.string.editor_new_drawing), Icons.Rounded.Draw, "sketch diagram whiteboard") {
            val then = later()
            services.createDrawing { name -> then { d, c -> Edits.insertEmbed(d, c.path, "zeichnung", name) } }
        }.takeIf { services.canCreateDrawing },
    ) + services.drawings().map { Insert(stringResource(R.string.editor_drawing, it), Icons.Rounded.Draw) { act { d, c -> Edits.insertEmbed(d, c.path, "zeichnung", it) } } } +
        services.catalogs().map { Insert(stringResource(R.string.editor_catalog, it), Icons.Rounded.GridOn) { act { d, c -> Edits.insertEmbed(d, c.path, "katalog", it) } } }
}

@Composable
private fun Tools(state: EditorState, line: Line, services: EditorServices) {
    val focus = LocalFocusManager.current
    val cell = line.frames.lastOrNull() is Frame.Cell
    val plain = cell || line.frames.lastOrNull() is Frame.Decision
    var linking by remember { mutableStateOf(false) }

    if (services.canAskAi) Tool(R.string.ai_ask, Icons.Rounded.AutoAwesome) { state.ask() }
    if (line.type != "horizontal_rule" && line.type != "embed") Tool(R.string.editor_select_lines, Icons.Rounded.SelectAll) { state.selectLines() }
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
        val link = line.spans.find { it.type == "link" && !isOwnAddress(it.text("href")) && state.selection.end in it.from..it.to }
        val linked = link != null && state.has("link")
        if (linked || !state.selection.collapsed) Toggle(R.string.editor_link, Icons.Rounded.Link, linked) { linking = true }
        if (!state.selection.collapsed) Menu(R.string.editor_colour, Icons.Rounded.Palette) { close ->
            for ((name, colour, tint) in colours()) DropdownMenuItem(
                { Text(name) }, { close(); state.colour(colour) },
                leadingIcon = { Icon(if (colour?.back == true) Icons.Rounded.FormatColorFill else Icons.Rounded.FormatColorText, null, tint = tint ?: LocalContentColor.current) },
            )
        }
        Tool(R.string.editor_reference, Icons.Rounded.AlternateEmail) { state.act { d, c -> Edits.replace(d, c.path, c.offset, c.offset, "$") } }
        if (services.canCreateTask && !state.selection.collapsed) Tool(R.string.editor_make_task, Icons.Rounded.AddTask) {
            val s = state.selection
            val text = line.text.substring(s.start, s.end)
            services.createTask(text) { ref -> state.linkTask(line.path, s.start, s.end, ref, text) }
        }
    }
    if (!plain) {
        Toggle(R.string.editor_todo, Icons.Rounded.Checklist, Edits.kindOf(line) == BlockKind.Check) { state.act { d, c -> Edits.setKind(d, c.path, BlockKind.Check) } }
        if (Edits.canOutdent(state.doc, line.path)) {
            Tool(R.string.editor_outdent, Icons.AutoMirrored.Rounded.FormatIndentDecrease) { state.act(op = Edits::outdent) }
            Tool(R.string.editor_indent, Icons.AutoMirrored.Rounded.FormatIndentIncrease, Edits.canIndent(state.doc, line.path)) { state.act(op = Edits::indent) }
        }
        Menu(R.string.editor_insert, Icons.Rounded.Add) { close ->
            for (i in inserts(services)) DropdownMenuItem({ Text(i.label) }, { close(); i.run(state) }, leadingIcon = { Icon(i.icon, null) })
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

    if (linking) LinkDialog(line.spans.find { it.type == "link" && !isOwnAddress(it.text("href")) && state.selection.end in it.from..it.to }?.text("href").orEmpty(), { linking = false }) { state.link(it) }
}

/** What can be done with a selection over several lines. */
@Composable
private fun SelectionBar(state: EditorState) {
    val clipboard = LocalContext.current.getSystemService(ClipboardManager::class.java)
    fun copy() { state.rangeText().takeIf { it.isNotEmpty() }?.let { clipboard.setPrimaryClip(ClipData.newPlainText(null, it)) } }
    Column {
        Text(
            stringResource(R.string.editor_select_hint), Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
            MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium,
        )
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Tool(R.string.editor_select_end, Icons.Rounded.Close) { state.endSelection() }
            Tool(R.string.editor_copy, Icons.Rounded.ContentCopy) { copy(); state.endSelection() }
            Tool(R.string.editor_cut, Icons.Rounded.ContentCut) { copy(); state.replaceRange("") }
            Tool(R.string.editor_paste, Icons.Rounded.ContentPaste) {
                clipboard.primaryClip?.getItemAt(0)?.text?.toString()?.takeIf { it.isNotEmpty() }?.let { state.replaceRange(it) }
            }
            Tool(R.string.editor_delete, Icons.Rounded.Delete) { state.replaceRange("") }
            Tool(R.string.editor_bold, Icons.Rounded.FormatBold) { state.markRange("strong") }
            Tool(R.string.editor_italic, Icons.Rounded.FormatItalic) { state.markRange("em") }
            Tool(R.string.editor_strike, Icons.Rounded.StrikethroughS) { state.markRange("strike") }
            Tool(R.string.editor_code, Icons.Rounded.Code) { state.markRange("code") }
            Menu(R.string.editor_colour, Icons.Rounded.Palette) { close ->
                for ((name, colour, tint) in colours()) DropdownMenuItem(
                    { Text(name) }, { close(); state.colourRange(colour) },
                    leadingIcon = { Icon(if (colour?.back == true) Icons.Rounded.FormatColorFill else Icons.Rounded.FormatColorText, null, tint = tint ?: LocalContentColor.current) },
                )
            }
        }
    }
}

@Composable
private fun LinkDialog(now: String, close: () -> Unit, set: (String?) -> Unit) {
    var address by remember { mutableStateOf(now) }
    AlertDialog(
        onDismissRequest = close,
        modifier = Modifier.dialogBack(close),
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
private fun EquationDialog(close: () -> Unit, set: (String) -> Unit) {
    var tex by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = close,
        modifier = Modifier.dialogBack(close),
        title = { Text(stringResource(R.string.editor_equation_inline)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                // A backtick or a line break would end the code it is stored in.
                OutlinedTextField(tex, { t -> tex = t.filter { it != '`' && it != '\n' } }, label = { Text("TeX") }, placeholder = { Text("E=mc^2") }, singleLine = true)
                if (tex.isNotBlank()) Equation(tex.trim())
            }
        },
        confirmButton = { Button({ set(tex.trim()); close() }, enabled = tex.isNotBlank()) { Text(stringResource(R.string.editor_insert)) } },
        dismissButton = { TextButton(close) { Text(stringResource(R.string.editor_cancel)) } },
    )
}

/** `set` gets the label and the address. */
@Composable
private fun ButtonDialog(pages: Boolean, close: () -> Unit, set: (String, String) -> Unit) {
    var label by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var action by remember { mutableStateOf(BUTTON_ACTIONS[0]) }
    val names = mapOf("task" to R.string.editor_button_task, "page" to R.string.editor_button_page, "todo" to R.string.editor_button_todo)
    AlertDialog(
        onDismissRequest = close,
        modifier = Modifier.dialogBack(close),
        title = { Text(stringResource(R.string.editor_button)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(4.dp)) {
                OutlinedTextField(label, { label = it }, label = { Text(stringResource(R.string.editor_button_label)) }, singleLine = true)
                for (a in BUTTON_ACTIONS) if (a != "page" || pages) Row(Modifier.fillMaxWidth().selectable(a == action, role = Role.RadioButton) { action = a }.heightIn(min = 48.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    RadioButton(a == action, null)
                    Text(stringResource(names.getValue(a)))
                }
                OutlinedTextField(title, { title = it }, label = { Text(stringResource(R.string.editor_button_title)) }, singleLine = true)
            }
        },
        confirmButton = { Button({ set(linkText(label), buttonHref(action, title.trim())); close() }, enabled = linkText(label).isNotEmpty() && title.isNotBlank()) { Text(stringResource(R.string.editor_insert)) } },
        dismissButton = { TextButton(close) { Text(stringResource(R.string.editor_cancel)) } },
    )
}

@Composable
private fun Tool(@StringRes label: Int, icon: ImageVector, enabled: Boolean = true, run: () -> Unit) =
    IconButton(run, enabled = enabled) { Icon(icon, stringResource(label)) }

@Composable
private fun Toggle(@StringRes label: Int, icon: ImageVector, on: Boolean, run: () -> Unit) =
    FilledIconToggleButton(on, { run() }, shapes = IconButtonDefaults.toggleableShapes(), colors = IconButtonDefaults.filledIconToggleButtonColors(containerColor = Color.Transparent)) { Icon(icon, stringResource(label)) }

@Composable
private fun Menu(@StringRes label: Int, icon: ImageVector, items: @Composable ColumnScope.(close: () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Tool(label, icon) { open = true }
        // Without the focus, so that the keyboard stays.
        DropdownMenu(open, { open = false }, properties = androidx.compose.ui.window.PopupProperties(focusable = false)) { items { open = false } }
    }
}
