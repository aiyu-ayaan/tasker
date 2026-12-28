package com.aiyu.tasker.pages

import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Gesture
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.canvas.*
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.Note
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*

/** The overview of a project without tasks: its canvases as they look, and what is written below. */
@Composable
internal fun Boards(ws: Workspace, notes: List<Note>, many: Boolean, inset: PaddingValues, wide: Dp) {
    val shell = LocalShell.current
    val (canvases, pages) = remember(notes) { notes.partition { it.type == "canvas" } }
    val days = remember(pages) { notesByDay(pages) }
    LazyVerticalGrid(GridCells.Adaptive(if (wide < 600.dp) 156.dp else 240.dp), Modifier.widthIn(max = 1200.dp).fillMaxSize(), contentPadding = inset, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items(canvases, { "n-${it.id}" }) { n ->
            Surface({ shell.tasker.openNote(n.id) }, Modifier.animateItem(placementSpec = moves()).sharedSurface("page-${n.id}"), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
                Column {
                    CanvasPreview(n.id, Modifier.fillMaxWidth().aspectRatio(4 / 3f).background(MaterialTheme.colorScheme.surfaceContainer))
                    Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(2.dp)) {
                        Text(n.title.ifBlank { stringResource(R.string.cv_untitled) }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                        Small(if (many) ws.project(n.projectId)?.name.orEmpty() else timeOf(n.updatedAt))
                    }
                }
            }
        }
        if (notes.isEmpty()) item("none", { GridItemSpan(maxLineSpan) }) { EmptyState(Icons.Rounded.Gesture, stringResource(R.string.no_pages), stringResource(R.string.no_pages_hint)) }
        for (d in days) {
            item("d-${d.day}", { GridItemSpan(maxLineSpan) }) { DayTitle(d.day, d.ago) }
            items(d.notes, { "n-${it.id}" }, { GridItemSpan(maxLineSpan) }) { n -> PageEntry(ws, n, many, Modifier.animateItem(placementSpec = moves())) }
        }
    }
}

/** A canvas in small, with everything on it. It follows what others draw. */
@Composable
private fun CanvasPreview(id: String, modifier: Modifier) {
    val tasker = LocalShell.current.tasker
    var doc by remember(id) { mutableStateOf<CanvasDoc?>(null) }
    DisposableEffect(id) {
        val d = tasker.joinCanvas(id)
        doc = d
        onDispose { d.leave() }
    }
    val d = doc ?: return Box(modifier)
    val version by d.version.collectAsState()
    val items = remember(version) { d.list.map { it.second }.filter { it !is Paper } }
    val painter = remember { Painter() }
    val ink = MaterialTheme.colorScheme.onSurface.toArgb()
    BoxWithConstraints(modifier.clipToBounds()) {
        if (items.isEmpty()) return@BoxWithConstraints
        val b = remember(items) { boxOfAll(items.map(d::boxOf)) }
        val k = minOf(1.0, (maxWidth.value - 24) / maxOf(1.0, b.w), (maxHeight.value - 24) / maxOf(1.0, b.h))
        val x = b.x + b.w / 2 - maxWidth.value / 2 / k
        val y = b.y + b.h / 2 - maxHeight.value / 2 / k
        for (i in items) if (i is Photo) AsyncImage(tasker.imageUrl(i.id), null, Modifier.offset(((i.x - x) * k).dp, ((i.y - y) * k).dp).size((i.w * k).dp, (i.h * k).dp), contentScale = ContentScale.FillBounds)
        Spacer(Modifier.fillMaxSize().drawBehind {
            drawIntoCanvas { c ->
                val to = c.nativeCanvas
                to.save()
                to.scale((k * density).toFloat(), (k * density).toFloat())
                for (i in items) if (i is Placed && i !is Photo) under(to, i, x, y, ink)
                val at = Camera(x, y)
                for (first in listOf(true, false)) for (i in items) if (i is Drawn && (i is Ink && i.tool == InkTool.Marker) == first) painter.paint(to, i, ink, at)
                to.restore()
            }
        })
    }
}

private fun under(to: android.graphics.Canvas, i: Placed, x: Double, y: Double, ink: Int) {
    val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG)
    to.save()
    to.translate((i.x - x).toFloat(), (i.y - y).toFloat())
    if (i !is Words) {
        paint.color = if (i is Sticky) android.graphics.Color.parseColor(i.color.ifEmpty { STICKIES[0] }) else ink
        if (i !is Sticky) paint.alpha = 36
        to.drawRect(0f, 0f, i.w.toFloat(), i.h.toFloat(), paint)
    }
    val words = when (i) { is Words -> i.text; is Sticky -> i.text; else -> "" }
    if (words.isNotEmpty()) {
        val size = if (i is Words) i.size else i.w / 11
        val by = if (i is Words) 0.0 else size * .7
        paint.color = if (i is Words) i.color.ifEmpty { null }?.let(android.graphics.Color::parseColor) ?: ink else 0xFF2B2B2B.toInt()
        paint.textSize = size.toFloat()
        to.translate(by.toFloat(), by.toFloat())
        StaticLayout.Builder.obtain(words, 0, words.length, paint, maxOf(1, (i.w - 2 * by).toInt())).setLineSpacing(0f, 1.2f).setAlignment(Layout.Alignment.ALIGN_NORMAL).build().draw(to)
    }
    to.restore()
}
