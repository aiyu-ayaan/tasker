package com.aiyu.tasker.library

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Draw
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.taskColors

/** All drawings of the open project, as `DrawingsPage.tsx`. Each belongs to a task, a section of the design book or a milestone. */
@Composable
fun Drawings(state: TaskerState, padding: PaddingValues) {
    val shell = LocalShell.current
    val t = shell.tasker
    val ws = state.ws
    val ids = state.projectIds
    val project = t.projectFor(true)?.takeIf(state::mayEdit)
    val dark = MaterialTheme.taskColors.dark
    val all = remember(state.boot, ws, ids) {
        state.boot?.drawings.orEmpty().mapNotNull { d ->
            val task = ws?.task(d.taskId)
            val milestone = if (task == null) ws?.milestone(d.milestoneId) else null
            val at = task?.projectId ?: milestone?.projectId ?: return@mapNotNull null
            if (at in ids) Shown(d.id, d.name, task?.id ?: milestone!!.id, task?.title ?: milestone!!.title, at, d.updatedAt) else null
        }.sortedByDescending { it.updatedAt }
    }
    val new = stringResource(R.string.new_drawing)
    val hint = stringResource(R.string.drawing_name)
    val create = stringResource(R.string.create)
    LazyVerticalGrid(
        GridCells.Adaptive(if (isCompact()) 156.dp else 240.dp), Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom()),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (project != null) item("bar", { GridItemSpan(maxLineSpan) }) {
            Box { FilledTonalButton({
                shell.prompt = Prompt(new, placeholder = hint, action = create) { name ->
                    if (name.any { it !in "[] " }) shell.scope.attempt(shell) { t.newDrawing(project, name).let { (owner, called) -> shell.open(Layer.DrawingEditor(owner, called)) } }
                }
            }) { Icon(Icons.Rounded.Draw, null); Spacer(Modifier.width(8.dp)); Text(new) } }
        }
        if (all.isEmpty()) item("none", { GridItemSpan(maxLineSpan) }) { EmptyState(Icons.Rounded.Draw, stringResource(R.string.no_drawings), stringResource(R.string.no_drawings_hint)) }
        items(all, { it.id }) { d ->
            Column(Modifier.animateItem(placementSpec = moves()).clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.surfaceContainer)) {
                // Who may only look goes to the text that shows it.
                val edit = stringResource(R.string.drawing_edit, d.name)
                Box(Modifier.fillMaxWidth().aspectRatio(4 / 3f).clickable(onClickLabel = edit) { if (state.mayEdit(d.projectId)) shell.open(Layer.DrawingEditor(d.ownerId, d.name)) else t.reveal(d.ownerId) }.padding(8.dp), Alignment.Center) {
                    // An empty drawing has no picture yet: then only its name shows.
                    var there by remember(d) { mutableStateOf(false) }
                    if (!there) Small(d.name)
                    AsyncImage(t.drawingUrl(d.ownerId, d.name, dark), d.name, Modifier.fillMaxSize(), onSuccess = { there = true }, contentScale = ContentScale.Fit)
                }
                Column(Modifier.fillMaxWidth().clickable { t.reveal(d.ownerId) }.heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.Center) {
                    Text(d.owner, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                    if (ids.size > 1) ws?.project(d.projectId)?.let { Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { ProjectMark(it, 8.dp); Small(it.name) } }
                }
            }
        }
    }
}

private data class Shown(val id: String, val name: String, val ownerId: String, val owner: String, val projectId: String, val updatedAt: String)
