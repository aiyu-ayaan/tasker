package com.aiyu.tasker.editor

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aiyu.tasker.engine.text.*
import io.ratex.RaTeXEngine
import io.ratex.RaTeXFontLoader
import io.ratex.RaTeXRenderer
import kotlin.math.ceil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/* What a line can be shown as instead of its letters: an equation, the text of another page, buttons. */

internal val Line.isMath: Boolean get() = type == "code_block" && Span(0, 0, "", attrs).text("params").trim() == MATH

private const val TEX_MAX = 4000
private const val EDGE_MAX = 20_000

/** Bounds of its own keep the library from going in circles or too deep. */
internal fun drawn(context: Context, tex: String, size: Float, colour: Int): Pair<RaTeXRenderer?, Int> {
    val wrong = null to R.string.editor_equation_wrong
    val large = null to R.string.editor_equation_large
    if (tex.length > TEX_MAX) return large
    return try {
        RaTeXFontLoader.ensureLoaded(context)
        val picture = RaTeXRenderer(RaTeXEngine.parseBlocking(tex, color = colour), size, RaTeXFontLoader::getTypeface)
        when {
            picture.widthPx <= 0 -> wrong
            picture.widthPx > EDGE_MAX || picture.totalHeightPx > EDGE_MAX -> large
            else -> picture to 0
        }
    } catch (_: Exception) {
        wrong
    }
}

/** An equation as it looks; what cannot be drawn shows its source. */
@Composable
internal fun Equation(tex: String, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val size = with(LocalDensity.current) { 20.sp.toPx() }
    val colour = colors.onSurface.toArgb()
    val context = LocalContext.current.applicationContext
    // `null` until the first one is ready; then the last one stays while the next is made.
    val made by produceState<Pair<RaTeXRenderer?, Int>?>(null, tex, size, colour) { value = withContext(Dispatchers.Default) { drawn(context, tex, size, colour) } }
    val picture = made?.first
    when {
        tex.isBlank() -> Text(stringResource(R.string.editor_equation_empty), modifier, colors.onSurfaceVariant)
        made == null -> Spacer(modifier.height(48.dp))
        picture == null -> Column(modifier.background(colors.errorContainer, MaterialTheme.shapes.small).padding(12.dp)) {
            Text(stringResource(made!!.second), color = colors.onErrorContainer, style = MaterialTheme.typography.labelMedium)
            Text(tex, color = colors.onErrorContainer, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace)
        }
        else -> Box(modifier.horizontalScroll(rememberScrollState())) {
            val (w, h) = with(LocalDensity.current) { ceil(picture.widthPx).toDp() to ceil(picture.totalHeightPx).toDp() }
            Canvas(Modifier.size(w, h).semantics { contentDescription = tex }) {
                drawIntoCanvas { picture.draw(it.nativeCanvas) }
            }
        }
    }
}

/** An equation in the line, ready to be drawn over its blank. [stretch]: how much wider than a blank; [scale]: below 1 if the line is too narrow. */
internal data class Placed(val span: Span, val picture: RaTeXRenderer, val stretch: Float, val scale: Float)

/** The equations of a line that the caret is not in. What is not ready or cannot be drawn keeps its source. */
@Composable
internal fun placedEquations(line: Line, caret: Int?, style: TextStyle, colour: Color, width: Int): List<Placed> {
    val spans = line.math
    if (spans.isEmpty()) return emptyList()
    val size = with(LocalDensity.current) { style.fontSize.toPx() }
    val argb = colour.toArgb()
    val context = LocalContext.current.applicationContext
    val sources = spans.map { line.text.substring(it.from, it.to) }
    val pictures by produceState(emptyMap<String, RaTeXRenderer>(), sources, size, argb) {
        value = withContext(Dispatchers.Default) { sources.filter { it.isNotBlank() }.mapNotNull { tex -> drawn(context, tex, size, argb).first?.let { tex to it } }.toMap() }
    }
    val measurer = rememberTextMeasurer()
    val blank = remember(measurer, style) { measurer.measure("\u00A0", style).size.width.coerceAtLeast(1) }
    return spans.zip(sources).mapNotNull { (span, tex) ->
        val picture = pictures[tex]?.takeUnless { caret != null && caret in span.from - 1..span.to + 1 } ?: return@mapNotNull null
        val scale = if (width > 0) minOf(1f, width / picture.widthPx) else 1f
        Placed(span, picture, ceil(picture.widthPx * scale) / blank, scale)
    }
}

/** While one writes in it, the source with the result below; else the equation alone, and a tap leads to the source. */
@Composable
internal fun MathBlock(line: Line, state: EditorState, services: EditorServices) {
    val here = state.path == line.path
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        if (here) LineField(line, state, services)
        Box(
            Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small)
                .then(if (state.writable && !here) Modifier.clickable(onClickLabel = stringResource(R.string.editor_equation_edit)) { state.focus(line.path, line.text.length, ask = true) } else Modifier)
                .heightIn(min = 48.dp).padding(vertical = 8.dp),
            Alignment.Center,
        ) { Equation(line.text) }
    }
}

/** The text of another page as it is now, to read. */
@Composable
internal fun SyncedBlock(line: Line, id: String, state: EditorState, services: EditorServices) {
    val colors = MaterialTheme.colorScheme
    val page = services.page(id)
    val title = page?.let { "${it.icon.ifEmpty { "📄" }} ${it.title}" } ?: line.text.removePrefix("$SYNCED ").trim()
    Column(Modifier.fillMaxWidth().chosen(state, line).padding(start = 12.dp, end = 4.dp, bottom = 4.dp)) {
        Row(Modifier.fillMaxWidth().tapToWrite(state, line), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Sync, stringResource(R.string.editor_synced), Modifier.size(18.dp), colors.onSurfaceVariant)
            Text(title, Modifier.weight(1f).padding(horizontal = 8.dp), colors.onSurfaceVariant, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (page != null) IconButton({ services.openUrl(pageHref(id)) }) { Icon(Icons.AutoMirrored.Rounded.OpenInNew, stringResource(R.string.editor_open_page, page.title), Modifier.size(20.dp)) }
            else Spacer(Modifier.height(48.dp))
        }
        if (services.canShow(id)) Box(Modifier.padding(end = 8.dp, bottom = 8.dp)) { services.PageText(id) }
    }
}

@Composable
internal fun FileBlock(line: Line, file: FileLink, state: EditorState, services: EditorServices) =
    Box(Modifier.fillMaxWidth().chosen(state, line).tapToWrite(state, line)) { services.FileView(file, line.text.trim()) }

/** The frame of a block one cannot write in, thicker when it is the one the toolbar works on. */
@Composable
internal fun Modifier.chosen(state: EditorState, line: Line): Modifier {
    val chosen = state.path == line.path
    return border(if (chosen) 2.dp else 1.dp, if (chosen) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.medium).clip(MaterialTheme.shapes.medium)
}

/** Buttons that have a line for themselves. A tap beside them leads into the line. */
@Composable
internal fun Buttons(line: Line, state: EditorState, services: EditorServices) = FlowRow(
    Modifier.fillMaxWidth().then(if (state.writable) Modifier.clickable(onClickLabel = stringResource(R.string.editor_edit_line)) { state.focus(line.path, line.text.length, ask = true) } else Modifier),
    Arrangement.spacedBy(8.dp),
) {
    for (s in line.buttons) FilledTonalButton({ press(s, line, state, services) }, ButtonDefaults.shapes(), Modifier.heightIn(min = 48.dp), state.writable) { Text(line.text.substring(s.from, s.to)) }
}

/** Whoever can only read cannot press a button either. */
internal fun press(button: Span, line: Line, state: EditorState, services: EditorServices) {
    val href = button.text("href")
    val (action, title) = buttonOf(href)?.takeIf { state.writable } ?: return
    when (action) {
        "task" -> if (services.canCreateTask) services.createTask(title) { ref -> state.below(line, href) { d, at, c -> Edits.addRefBelow(d, at, ref, c) } }
        "page" -> if (services.canCreatePage) services.createPage(title) { services.openUrl(pageHref(it)) }
        "todo" -> state.below(line, href) { d, at, c -> Edits.addTodo(d, at, title, c) }
    }
}
