package com.aiyu.tasker.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowRight
import androidx.compose.material.icons.rounded.ArrowDropDown
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.ui.R as UiR
import com.aiyu.tasker.engine.model.Term
import com.aiyu.tasker.engine.logic.TermHit
import androidx.compose.ui.semantics.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.material.icons.rounded.Close
import com.aiyu.tasker.engine.logic.shiftOver
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.engine.live.Person
import com.aiyu.tasker.engine.text.*

private val INDENT = 26.dp

@Composable
internal fun BlockRow(block: Block, above: Block?, below: Block?, state: EditorState, services: EditorServices, placeholder: String? = null) {
    val line = block.lines[0]
    val before = (above as? Block.One)?.line
    val decision = line.frames.lastOrNull() as? Frame.Decision
    // Entries of a list and lines of a quote stand closer together than paragraphs.
    val close = before?.frames.orEmpty().any { it is Frame.Bullet || it is Frame.Quote } && line.frames.isNotEmpty()
    val gap = if (above == null || decision?.why == true) 0.dp else if (close || line.type == "question" && before?.type == "question") 4.dp else 12.dp
    val boxed = boxOf(block)
    val goesOn = boxed != null && boxOf(above) == boxed
    val box = if (boxed == null) Modifier else {
        val round = MaterialTheme.shapes.medium
        val none = CornerSize(0.dp)
        val last = boxOf(below) != boxed
        val shape = round.copy(
            topStart = if (goesOn) none else round.topStart, topEnd = if (goesOn) none else round.topEnd,
            bottomStart = if (last) round.bottomStart else none, bottomEnd = if (last) round.bottomEnd else none,
        )
        Modifier.background(MaterialTheme.colorScheme.surfaceContainerHigh, shape).padding(start = 12.dp, end = 12.dp, top = if (goesOn) 4.dp else 10.dp, bottom = if (last) 10.dp else 0.dp)
    }
    // A whole block in the middle of a selection is tinted; its two ends and the cells show the letters.
    val within = block !is Block.Table && state.range.let { r -> r != null && r.first < Caret(line.path, 0) && Caret(line.path, 0) < r.second && line.path != r.first.path && line.path != r.second.path }
    val around = Modifier.fillMaxWidth().padding(top = if (goesOn) 0.dp else if (line.column) maxOf(gap, 8.dp) else gap).then(box)
        .then(if (within) Modifier.background(LocalTextSelectionColors.current.backgroundColor) else Modifier)
    if (block is Block.Table) return Box(around) { TableBlock(block, state, services) }
    // Some of these measure themselves by the room they get, which a row of equal heights cannot ask about.
    val whole: (@Composable () -> Unit)? = line.synced?.takeIf { !services.nested }?.let { id -> { SyncedBlock(line, id, state, services) } }
        ?: line.file?.let { f -> { FileBlock(line, f, state, services) } }
        ?: if (line.isMath) ({ MathBlock(line, state, services) }) else if (line.type == "embed") ({ Embed(line, state, services) }) else if (line.isDiagram) ({ LineField(line, state, services) }) else null
    if (whole != null) return Box(around.padding(start = INDENT * line.frames.count { it is Frame.Bullet && it.column == null })) { whole() }
    // A column that begins with something else than text has an empty first line.
    if (line.column && line.text.length <= line.sign && state.path != line.path && boxed != null && boxOf(below) == boxed) return Spacer(around)
    Row(around.height(IntrinsicSize.Min)) {
        line.frames.forEachIndexed { i, f ->
            when (f) {
                is Frame.Quote -> if (!f.callout || i > 0) Box(Modifier.padding(end = 12.dp).width(3.dp).fillMaxHeight().background(MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.extraSmall))
                is Frame.Bullet -> if (f.column == null) BulletMark(f, line, state)
                else -> Unit
            }
        }
        Column(Modifier.weight(1f)) {
            when {
                line.type == "horizontal_rule" -> HorizontalDivider(Modifier.padding(vertical = 12.dp).tapToWrite(state, line))
                line.type == "paragraph" && line.frames.isEmpty() && line.text == TOC -> Contents(line, state)
                line.type == "question" -> Question(line, state, services)
                decision != null -> DecisionPart(decision, line, state, services)
                line.buttons.isNotEmpty() && state.path != line.path -> Buttons(line, state, services)
                else -> LineField(line, state, services, placeholder = if (line.column) stringResource(R.string.editor_column_n, (line.frames.last() as Frame.Bullet).column!! + 1) else placeholder)
            }
            for (url in line.loneLinks) LinkCard(url, services)
        }
    }
}

/** Is this the first line of a column? */
private val Line.column: Boolean get() = sign > 0 && toggle == null

/** The callout or column a block stands in, which has a background of its own. */
private fun boxOf(block: Block?): List<Int>? = block?.lines?.first()?.let { l ->
    if ((l.frames.firstOrNull() as? Frame.Quote)?.callout == true) l.path.take(1)
    else l.frames.firstNotNullOfOrNull { f -> (f as? Frame.Bullet)?.takeIf { it.column != null }?.path }
}

/** The headings of the page. A tap on one goes there, a tap on the title lets one move or delete the block. */
@Composable
private fun Contents(line: Line, state: EditorState) {
    val chosen = state.path == line.path
    Column(Modifier.fillMaxWidth().then(if (chosen) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, MaterialTheme.shapes.small) else Modifier)) {
        Text(stringResource(R.string.editor_toc), Modifier.fillMaxWidth().tapToWrite(state, line).padding(vertical = 6.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
        val headings = state.lines.filter { it.type == "heading" }
        if (headings.isEmpty()) Text(stringResource(R.string.editor_toc_empty), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        for (h in headings) Text(
            h.text, Modifier.fillMaxWidth().clickable { state.scrollTo(h.path) }.padding(vertical = 10.dp).padding(start = 16.dp * (Span(0, 0, "", h.attrs).text("level").toIntOrNull()?.minus(1) ?: 0)),
            MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
private fun BulletMark(f: Frame.Bullet, line: Line, state: EditorState) {
    val colors = MaterialTheme.colorScheme
    val checked = f.checked
    Box(Modifier.width(if (checked != null) 36.dp else INDENT), contentAlignment = Alignment.TopStart) {
        if (!f.first) return@Box
        val open = line.toggle
        when {
            open != null -> Icon(
                if (open) Icons.Rounded.ArrowDropDown else Icons.AutoMirrored.Rounded.ArrowRight, stringResource(if (open) R.string.editor_toggle_close else R.string.editor_toggle_open),
                Modifier.offset(x = (-2).dp).size(INDENT).clip(MaterialTheme.shapes.small).clickable(enabled = state.writable) { state.act { d, c -> Edits.flipToggle(d, f.path, c) } },
                tint = colors.primary,
            )
            checked != null -> CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 32.dp) {
                Checkbox(checked, { state.act { d, _ -> Edits.toggleCheck(d, line.path) } }, Modifier.offset(x = (-6).dp, y = (-4).dp), enabled = state.writable)
            }
            f.number != null -> Text("${f.number}.", style = MaterialTheme.typography.bodyLarge, color = colors.onSurfaceVariant)
            else -> Text(if (line.frames.count { it is Frame.Bullet } % 2 == 1) "•" else "◦", Modifier.padding(start = 6.dp), style = MaterialTheme.typography.bodyLarge, color = colors.primary)
        }
    }
}

/** A block without text: a tap puts the caret there, so that the toolbar can move or delete it. */
internal fun Modifier.tapToWrite(state: EditorState, line: Line) = if (state.writable) clickable { state.focus(line.path, 0) } else this

@Composable
private fun Embed(line: Line, state: EditorState, services: EditorServices) {
    val name = Span(0, 0, "embed", line.attrs).text("name")
    val chosen = state.path == line.path
    Box(
        Modifier.fillMaxWidth().tapToWrite(state, line)
            .border(if (chosen) 2.dp else 1.dp, if (chosen) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.medium)
            .clip(MaterialTheme.shapes.medium),
    ) {
        if (Span(0, 0, "embed", line.attrs).text("kind") == "katalog") services.CatalogView(name, state.writable)
        else services.Drawing(name, Modifier.fillMaxWidth())
    }
}

@Composable
private fun Question(line: Line, state: EditorState, services: EditorServices) {
    val answer = line.attrs["answer"].takeIf { it != kotlinx.serialization.json.JsonNull }?.let { Span(0, 0, "", line.attrs).text("answer") }
    val colors = MaterialTheme.colorScheme
    fun answer(text: String?) = state.act(typing = true) { d, _ ->
        Edits.setAttrs(d, line.path, mapOf("answer" to (text?.let { kotlinx.serialization.json.JsonPrimitive(it) } ?: kotlinx.serialization.json.JsonNull)))
    }
    Column(Modifier.fillMaxWidth().background(if (answer == null) colors.tertiaryContainer else colors.surfaceContainerLow, MaterialTheme.shapes.medium).padding(start = 12.dp, top = 4.dp, bottom = 4.dp, end = 4.dp)) {
        val on = if (answer == null) colors.onTertiaryContainer else colors.onSurface
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.heightIn(min = 40.dp)) {
            Text(if (answer == null) "?" else "✓", Modifier.width(22.dp), color = on, style = MaterialTheme.typography.titleMedium)
            Box(Modifier.weight(1f).padding(vertical = 6.dp)) { LineField(line, state, services, color = on) }
            if (state.writable) TextButton({ answer(if (answer == null) "" else null) }) { Text(stringResource(if (answer == null) R.string.editor_answer else R.string.editor_reopen)) }
        }
        if (answer != null) {
            var text by remember(line.path) { mutableStateOf(answer) }
            LaunchedEffect(answer) { if (answer != text.trim()) text = answer }
            BasicTextField(
                text, { text = it.replace('\n', ' '); answer(text.trim()) }, Modifier.fillMaxWidth().padding(start = 22.dp, bottom = 10.dp, end = 8.dp),
                readOnly = !state.writable, textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.onSurfaceVariant), cursorBrush = SolidColor(colors.primary),
                decorationBox = { inner -> Box { if (text.isEmpty()) Text(stringResource(R.string.editor_answer_hint), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant); inner() } },
            )
        }
    }
}

@Composable
private fun DecisionPart(f: Frame.Decision, line: Line, state: EditorState, services: EditorServices) {
    val colors = MaterialTheme.colorScheme
    val big = MaterialTheme.shapes.medium
    val none = androidx.compose.foundation.shape.CornerSize(0.dp)
    val shape = if (f.why) big.copy(topStart = none, topEnd = none) else big.copy(bottomStart = none, bottomEnd = none)
    Column(Modifier.fillMaxWidth().background(colors.secondaryContainer, shape).padding(horizontal = 16.dp).padding(top = if (f.why) 4.dp else 12.dp, bottom = if (f.why) 14.dp else 0.dp)) {
        if (!f.why) Text(if (f.date.isEmpty()) stringResource(R.string.editor_decided) else stringResource(R.string.editor_decided_on, f.date), style = MaterialTheme.typography.labelMedium, color = colors.onSecondaryContainer)
        LineField(line, state, services, color = colors.onSecondaryContainer, placeholder = stringResource(if (f.why) R.string.editor_decision_why else R.string.editor_decision_title))
    }
}

@Composable
private fun TableBlock(block: Block.Table, state: EditorState, services: EditorServices) {
    val rows = block.lines.groupBy { (it.frames.last() as Frame.Cell).row }.values.toList()
    val line = MaterialTheme.colorScheme.outlineVariant
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        val width = maxOf(120.dp, (maxWidth - 1.dp) / rows.maxOf { it.size })
        Column(Modifier.horizontalScroll(rememberScrollState()).border(1.dp, line, MaterialTheme.shapes.small).clip(MaterialTheme.shapes.small)) {
            for (cells in rows) {
                Row(Modifier.height(IntrinsicSize.Min)) {
                    for (cell in cells) {
                        val f = cell.frames.last() as Frame.Cell
                        Box(
                            Modifier.width(width).fillMaxHeight()
                                .background(if (f.header) MaterialTheme.colorScheme.surfaceContainer else Color.Transparent)
                                .drawBehind {
                                    if (f.column > 0) drawLine(line, Offset.Zero, Offset(0f, size.height))
                                    if (f.row > 0) drawLine(line, Offset.Zero, Offset(size.width, 0f))
                                }.padding(horizontal = 10.dp, vertical = 9.dp),
                        ) { LineField(cell, state, services, align = when (f.align) { "center" -> TextAlign.Center; "right" -> TextAlign.End; else -> TextAlign.Start }) }
                    }
                }
            }
        }
    }
}

@Composable
internal fun styleOf(line: Line): TextStyle {
    val t = MaterialTheme.typography
    return when (line.type) {
        "heading" -> when (Edits.kindOf(line)) { BlockKind.Heading1 -> t.headlineSmall; BlockKind.Heading2 -> t.titleLarge; else -> t.titleMedium }
        "code_block" -> t.bodyMedium.copy(fontFamily = FontFamily.Monospace)
        "table_header", "decision_title" -> t.bodyLarge.copy(fontWeight = FontWeight.SemiBold)
        "table_cell" -> t.bodyMedium
        else -> t.bodyLarge
    }
}

/** One line to write in. */
@Composable
internal fun LineField(
    whole: Line, state: EditorState, services: EditorServices,
    color: Color = MaterialTheme.colorScheme.onSurface, align: TextAlign = TextAlign.Start, placeholder: String? = null,
) {
    val colors = MaterialTheme.colorScheme
    val line = state.asShown(whole)
    val here = state.path == line.path
    val turn = state.turn
    // While reading, one can still select and copy.
    var reading by remember(line.text) { mutableStateOf(TextFieldValue(START + line.text)) }
    val focus = remember { FocusRequester() }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    // The equation to show below the line: where the caret is, or the one a reader tapped.
    var tapped by remember(line) { mutableStateOf<Span?>(null) }
    val equation = if (here) line.math.find { state.selection.end in it.from - 1..it.to + 1 } else tapped
    val others = state.people.mapNotNull { p ->
        p.caret?.takeIf { it.path == line.path }?.let { p.copy(caret = it.copy(offset = shiftOver(whole.text, line.text, it.offset))) }
    }
    val shell = LocalShell.current
    val inView = remember { BringIntoViewRequester() }
    if (others.any { it.id == shell.jump }) LaunchedEffect(shell.jump) { inView.bringIntoView(); shell.jump = null }
    val done = (line.frames.lastOrNull() as? Frame.Bullet)?.let { it.checked == true && it.first } == true
    val plain = styleOf(line).copy(color = if (done) colors.onSurfaceVariant else color, textAlign = align, textDecoration = if (done) TextDecoration.LineThrough else null)
    var width by remember { mutableIntStateOf(0) }
    val equations = placedEquations(line, state.selection.end.takeIf { here }, plain, plain.color, width)
    val look = remember(line, colors, services, equations) { LineLook(line, colors, services, equations) }
    // A tall equation needs a higher line.
    val style = if (equations.isEmpty()) plain else with(LocalDensity.current) {
        plain.copy(lineHeight = maxOf(plain.lineHeight.toPx(), equations.maxOf { it.picture.totalHeightPx * it.scale } + 4).toSp())
    }
    val terms = state.hits[whole.path].orEmpty().map { it.copy(from = shiftOver(whole.text, line.text, it.from), to = shiftOver(whole.text, line.text, it.to)) }
    var explained by remember(whole.path) { mutableStateOf<String?>(null) }
    LaunchedEffect(here) { if (!here && state.writable) explained = null }
    val explain = terms.map { t -> t.term to stringResource(R.string.editor_term_explain, t.term) }
    LaunchedEffect(state.focusCall, here) { if (here && state.focusCall > 0) runCatching { focus.requestFocus() } }
    val code = line.type == "code_block"
    Column(Modifier.fillMaxWidth().then(if (code) Modifier.background(colors.surfaceContainer, MaterialTheme.shapes.small).padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 12.dp) else Modifier)) {
        if (code && !line.isMath) CodeHead(line, state)
        BasicTextField(
            value = if (here) state.input else reading,
            onValueChange = { if (state.writable) state.typed(line.path, it, turn) else reading = it },
            modifier = Modifier.fillMaxWidth().onSizeChanged { width = it.width }.bringIntoViewRequester(inView).focusRequester(focus)
                // The underline of a term and a drawn equation are only there to be seen.
                .semantics {
                    if (equations.isNotEmpty()) stateDescription = equations.joinToString { line.text.substring(it.span.from, it.span.to) }
                    if (explain.isNotEmpty()) customActions = explain.map { (term, label) -> CustomAccessibilityAction(label) { explained = term; true } }
                }
                .onFocusChanged {
                    if (it.isFocused && state.writable && state.path != line.path) state.focus(line.path, (reading.selection.end - 1).coerceAtLeast(0))
                    else if (!it.isFocused && state.focusedOnce == line.path) state.blur(line.path)
                    if (it.isFocused) state.focusedOnce = line.path
                }
                .then(if (state.range == null) Modifier else Modifier.endOfSelection(look, { layout }) { state.extendTo(Caret(whole.path, it.coerceIn(0, whole.text.length))) })
                .tapOnSpans(look, { layout }, terms, { explained = it.takeIf { t -> t != explained } }) { span ->
                    when (span.type) {
                        "ref" -> services.openRef(span.text("n").toInt())
                        "linked" -> services.openRef(span.text("ref").toInt())
                        "code" -> if (state.writable) return@tapOnSpans false else tapped = span.takeIf { it != tapped }
                        else -> if (buttonOf(span.text("href")) != null) press(span, line, state, services) else services.openUrl(span.text("href"))
                    }
                    true
                }
                .drawSelection(selected(state, whole), look) { layout }
                .drawMarks(terms, services.terms, look, equations) { layout }
                .drawOthers(others, look) { layout },
            readOnly = !state.writable,
            textStyle = style,
            cursorBrush = SolidColor(colors.primary),
            visualTransformation = look,
            keyboardOptions = KeyboardOptions(capitalization = if (code) KeyboardCapitalization.None else KeyboardCapitalization.Sentences),
            onTextLayout = { layout = it },
            decorationBox = { inner -> Box { if (placeholder != null && line.text.length <= line.sign) Text(placeholder, style = style.copy(color = colors.onSurfaceVariant)); inner() } },
        )
        services.terms.takeIf { explained != null }?.find { it.term == explained }?.let { Explanation(it) { explained = null } }
        if (line.isDiagram) Diagram(line.text, Modifier.padding(top = 8.dp))
        if (equation != null) Equation(line.text.substring(equation.from, equation.to), Modifier.padding(vertical = 6.dp))
        for (s in line.spans) if (s.type == "image") services.Picture(s.text("src"), s.text("alt"), Modifier.padding(vertical = 6.dp).fillMaxWidth().clip(MaterialTheme.shapes.medium))
    }
}

/** The letters of this line in a selection over several; a whole line in its middle is tinted by its row. */
private fun selected(state: EditorState, line: Line): Pair<Int, Int>? {
    val (a, b) = state.range ?: return null
    val cell = line.frames.lastOrNull() is Frame.Cell
    val from = if (line.path == a.path) a.offset else 0.takeIf { line.path == b.path || cell && a < Caret(line.path, 0) && Caret(line.path, 0) < b }
    return from?.let { it to if (line.path == b.path) b.offset else line.text.length }
}

@Composable
private fun Modifier.drawSelection(part: Pair<Int, Int>?, look: LineLook, layout: () -> TextLayoutResult?): Modifier {
    if (part == null) return this
    val colour = LocalTextSelectionColors.current.backgroundColor
    return drawBehind {
        val l = layout() ?: return@drawBehind
        val end = l.layoutInput.text.length
        val from = look.mapping.originalToTransformed(part.first + 1).coerceAtMost(end)
        val to = look.mapping.originalToTransformed(part.second + 1).coerceAtMost(end)
        if (from < to) drawPath(l.getPathForRange(from, to), colour)
    }
}

/** While a selection over lines is open, a tap says where it ends, instead of setting the caret. */
private fun Modifier.endOfSelection(look: LineLook, layout: () -> TextLayoutResult?, at: (Int) -> Unit) = pointerInput(look) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val up = waitForUpOrCancellation(PointerEventPass.Initial) ?: return@awaitEachGesture
        if (up.uptimeMillis - down.uptimeMillis > viewConfiguration.longPressTimeoutMillis) return@awaitEachGesture
        val l = layout() ?: return@awaitEachGesture
        up.consume()
        at(look.mapping.transformedToOriginal(l.getOffsetForPosition(down.position)) - 1)
    }
}

/** A tap on a reference, a link or a button is for `run`; where that says no, and anywhere else, it sets the caret. */
private fun Modifier.tapOnSpans(look: LineLook, layout: () -> TextLayoutResult?, terms: List<TermHit>, term: (String) -> Unit, run: (Span) -> Boolean) = pointerInput(look, terms) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val l = layout() ?: return@awaitEachGesture
        if (!l.multiParagraph.let { down.position.y <= it.height && down.position.x <= l.getLineRight(l.getLineForVerticalPosition(down.position.y)) }) return@awaitEachGesture
        val shown = l.getOffsetForPosition(down.position)
        val span = look.spanAt(shown)
        val at = look.mapping.transformedToOriginal(shown) - 1
        val hit = terms.find { at >= it.from && at < it.to }
        if (span == null && hit == null) return@awaitEachGesture
        val up = waitForUpOrCancellation(PointerEventPass.Initial) ?: return@awaitEachGesture
        if (up.uptimeMillis - down.uptimeMillis > viewConfiguration.longPressTimeoutMillis) return@awaitEachGesture
        // A tap on a term still sets the caret: a term is a word like the others.
        if (span == null) term(hit!!.term) else if (run(span)) up.consume()
    }
}

/** Under the words of the glossary dots, dashes while one has no explanation; and the equations over their blanks. */
@Composable
private fun Modifier.drawMarks(hits: List<TermHit>, terms: List<Term>, look: LineLook, equations: List<Placed>, layout: () -> TextLayoutResult?): Modifier {
    if (hits.isEmpty() && equations.isEmpty()) return this
    val colors = MaterialTheme.colorScheme
    return drawWithContent {
        drawContent()
        val l = layout() ?: return@drawWithContent
        val end = l.layoutInput.text.length
        for (h in hits) {
            val defined = terms.find { it.term == h.term }?.desc.orEmpty().isNotBlank()
            val dash = if (defined) floatArrayOf(1.dp.toPx(), 2.dp.toPx()) else floatArrayOf(4.dp.toPx(), 3.dp.toPx())
            val from = look.mapping.originalToTransformed(h.from + 1).coerceAtMost(end)
            val to = look.mapping.originalToTransformed(h.to + 1).coerceAtMost(end)
            for (i in from until to) {
                val box = l.getBoundingBox(i)
                drawLine(if (defined) colors.onSurfaceVariant else colors.tertiary, Offset(box.left, box.bottom - 2.dp.toPx()), Offset(box.right, box.bottom - 2.dp.toPx()), 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(dash))
            }
        }
        for (e in equations) {
            val at = look.placeOf(e)
            if (at >= end) continue
            val row = l.getLineForOffset(at)
            val height = e.picture.totalHeightPx * e.scale
            val top = (l.getLineBaseline(row) - e.picture.heightPx * e.scale).coerceAtMost(l.getLineBottom(row) - height).coerceAtLeast(l.getLineTop(row))
            val left = l.getBoundingBox(at).left
            drawIntoCanvas {
                it.save()
                it.translate(left, top)
                it.scale(e.scale, e.scale)
                e.picture.draw(it.nativeCanvas)
                it.restore()
            }
        }
    }
}

@Composable
private fun Explanation(term: Term, close: () -> Unit) {
    Surface(Modifier.fillMaxWidth().padding(vertical = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }, MaterialTheme.shapes.medium, MaterialTheme.colorScheme.surfaceContainerHigh) {
        Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
                Text(term.term, style = MaterialTheme.typography.titleSmall)
                Text(term.desc.ifBlank { stringResource(R.string.editor_term_none) }, style = MaterialTheme.typography.bodyMedium)
            }
            IconButton(close) { Icon(Icons.Rounded.Close, stringResource(UiR.string.close)) }
        }
    }
}

/** Where the others write, with their names. */
@Composable
private fun Modifier.drawOthers(people: List<Person>, look: LineLook, layout: () -> TextLayoutResult?): Modifier {
    if (people.isEmpty()) return this
    val measurer = rememberTextMeasurer()
    val label = MaterialTheme.typography.labelSmall
    return drawWithContent {
        drawContent()
        val l = layout() ?: return@drawWithContent
        for (p in people) {
            val at = look.mapping.originalToTransformed(p.caret!!.offset + 1).coerceIn(0, l.layoutInput.text.length)
            val r = l.getCursorRect(at)
            // The same colour as on the web: the hue comes from the name.
            val c = Color.hsl(p.name.fold(0) { h, ch -> (h * 31 + ch.code) % 360 }.toFloat(), .55f, .38f)
            drawRect(c, Offset(r.left - 1.dp.toPx(), r.top), Size(2.dp.toPx(), r.height))
            val name = measurer.measure(p.name, label.copy(color = Color.White))
            val x = r.left.coerceAtMost((size.width - name.size.width - 8.dp.toPx()).coerceAtLeast(0f))
            drawRoundRect(c, Offset(x, r.top - name.size.height), Size(name.size.width + 8.dp.toPx(), name.size.height.toFloat()), CornerRadius(4.dp.toPx()))
            drawText(name, topLeft = Offset(x + 4.dp.toPx(), r.top - name.size.height))
        }
    }
}
