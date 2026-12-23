package com.aiyu.tasker.editor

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
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aiyu.tasker.engine.text.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import ru.noties.jlatexmath.JLatexMathDrawable

/* What a line can be shown as instead of its letters: an equation, the text of another page, buttons. */

internal val Line.isMath: Boolean get() = type == "code_block" && Span(0, 0, "", attrs).text("params").trim() == MATH

/** The library keeps its settings in static fields, so one at a time. */
private val TEX = Dispatchers.Default.limitedParallelism(1)
/** Commands that define others could go round in circles, and some read files. */
private val REFUSED = Regex("""\\((re)?new(command|environment)|includegraphics|jlm)""")
private const val TEX_MAX = 4000
private const val EDGE_MAX = 20_000

private fun drawableOf(tex: String, size: Float, colour: Int): JLatexMathDrawable? {
    if (tex.length > TEX_MAX || REFUSED.containsMatchIn(tex) || !balancedTex(tex)) return null
    return try {
        JLatexMathDrawable.builder(tex).textSize(size).color(colour).build().takeIf { it.intrinsicWidth in 1..EDGE_MAX && it.intrinsicHeight in 1..EDGE_MAX }
    } catch (_: Exception) {
        null
    } catch (_: StackOverflowError) {
        null
    }
}

/** An equation as it looks; what is not valid TeX shows its source. */
@Composable
internal fun Equation(tex: String, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val size = with(LocalDensity.current) { 20.sp.toPx() }
    val colour = colors.onSurface.toArgb()
    // `null` until the first one is ready; then the last one stays while the next is made.
    val made by produceState<Pair<String, JLatexMathDrawable?>?>(null, tex, size, colour) { value = withContext(TEX) { tex to drawableOf(tex, size, colour) } }
    val drawable = made?.second
    when {
        tex.isBlank() -> Text(stringResource(R.string.editor_equation_empty), modifier, colors.onSurfaceVariant)
        made == null -> Spacer(modifier.height(48.dp))
        drawable == null -> Column(modifier.background(colors.errorContainer, MaterialTheme.shapes.small).padding(12.dp)) {
            Text(stringResource(R.string.editor_equation_wrong), color = colors.onErrorContainer, style = MaterialTheme.typography.labelMedium)
            Text(tex, color = colors.onErrorContainer, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace)
        }
        else -> Box(modifier.horizontalScroll(rememberScrollState())) {
            val (w, h) = with(LocalDensity.current) { drawable.intrinsicWidth.toDp() to drawable.intrinsicHeight.toDp() }
            Canvas(Modifier.size(w, h).semantics { contentDescription = tex }) {
                drawable.setBounds(0, 0, drawable.intrinsicWidth, drawable.intrinsicHeight)
                drawIntoCanvas { drawable.draw(it.nativeCanvas) }
            }
        }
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
