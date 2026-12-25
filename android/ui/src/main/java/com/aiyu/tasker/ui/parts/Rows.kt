package com.aiyu.tasker.ui.parts

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.sharedSurface
import com.aiyu.tasker.ui.theme.hexColor
import com.aiyu.tasker.ui.theme.tabular
import kotlinx.serialization.json.JsonPrimitive

@Composable
fun titleOf(title: String): String = title.ifBlank { stringResource(R.string.untitled) }

/** What the row shows: the task's own status, or what its subtasks make of it. */
fun shownStatus(ws: Workspace, t: Task): Status = implicitStatus(ws, t) ?: ownStatus(t)

/** Tapping it finishes the task; refused while something below is open. */
@Composable
fun StatusButton(ws: Workspace, t: Task, enabled: Boolean, size: Dp = 22.dp) {
    val shell = LocalShell.current
    val status = shownStatus(ws, t)
    val label = stringResource(status.label)
    val toggle = {
        val refused = if (t.isDone()) null else doneRefusal(ws, t)
        if (refused != null) shell.menu(t.title) { statusMenu(shell, t.id) }
        else shell.tasker.patch("task", t.id, mapOf("status" to JsonPrimitive(if (t.isDone()) "open" else "done")))
    }
    Box(
        Modifier.size(48.dp).then(LocalDragList.current?.exempt ?: Modifier).clip(MaterialTheme.shapes.medium).rightClick({ if (enabled) shell.menu(t.title) { statusMenu(shell, t.id) } }).combinedClickable(enabled, role = Role.Checkbox, onLongClick = { shell.menu(t.title) { statusMenu(shell, t.id) } }, onClick = toggle)
            .semantics { contentDescription = label },
        Alignment.Center,
    ) { StatusMark(status, size = size, faded = ownImplicit(t, implicitStatus(ws, t))) }
}

/** One task in a list. Tap opens it, holding it opens its menu; with a selection running ([multi]), a tap adds to it. */
@Composable
fun TaskRow(
    ws: Workspace, t: Task, modifier: Modifier = Modifier, depth: Int = 0, project: Boolean = false, milestone: Boolean = false,
    picked: Boolean = false, multi: Set<String> = emptySet(), canEdit: Boolean = true, fold: (@Composable () -> Unit)? = null, onMenu: () -> Unit, onOpen: () -> Unit,
) {
    val shell = LocalShell.current
    val chosen = t.id in multi
    val onTap = { if (multi.isEmpty()) onOpen() else shell.tasker.toggleMulti(t.id) }
    val back by androidx.compose.animation.animateColorAsState(
        // Beside the list it is the one being looked at, not one of several chosen.
        if (chosen || picked && !hasSidePane()) MaterialTheme.colorScheme.primaryContainer else if (picked) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent, label = "picked",
    )
    Row(
        modifier.fillMaxWidth().sharedSurface("task-${t.id}").clip(MaterialTheme.shapes.medium).background(back).marked(chosen || picked)
            .rightClick(onMenu).combinedClickable(onLongClick = onMenu, onClick = onTap)
            .padding(start = 4.dp + 20.dp * depth.coerceAtMost(5), end = 8.dp).heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (multi.isNotEmpty()) Checkbox(chosen, { onTap() }) else StatusButton(ws, t, canEdit)
        Column(Modifier.weight(1f).padding(vertical = 8.dp), Arrangement.spacedBy(3.dp)) {
            Text(
                titleOf(t.title), style = MaterialTheme.typography.bodyLarge, maxLines = 3, overflow = TextOverflow.Ellipsis,
                color = if (t.isDone() || t.title.isBlank()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                textDecoration = if (t.isDone()) TextDecoration.LineThrough else null,
            )
            TaskFacts(ws, t, project, milestone)
        }
        if (isBlocked(ws, t) && !t.isDone()) Icon(Icons.Rounded.Lock, stringResource(R.string.status_blocked), Modifier.padding(horizontal = 6.dp).size(16.dp), MaterialTheme.colorScheme.error)
        if (t.prio != 0) PrioMark(t.prio, Modifier.padding(horizontal = 6.dp).semantics { })
        fold?.invoke()
    }
}

/** The small print of a task: what it belongs to, how far it is, its mark and labels. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskFacts(ws: Workspace, t: Task, project: Boolean, milestone: Boolean) {
    val kids = remember(ws, t) { ws.countedKids(t.id) }
    val list = remember(t.desc) { checklist(t.desc) }
    val mark = remember(ws, t) { effectiveMark(ws, t) }
    val tags = remember(ws, t) { effectiveTags(ws, t) }
    val total = kids.size + list.total
    val ms = if (milestone) ws.milestoneOf(t) else null
    if (total == 0 && mark == null && tags.tags.isEmpty() && ms == null && !project) return
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        if (project) ws.project(t.projectId)?.let { ProjectMark(it) }
        if (ms != null) Small(titleOf(ms.title))
        if (total > 0) Small("${kids.count { it.isDone() } + list.done}/$total")
        if (mark != null) Small("${mark.emoji} ${mark.name}")
        for (g in tags.own) Tag(g)
        for (g in tags.extra) Tag(g.tag, faded = true)
    }
}

@Composable
fun Small(text: String, modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.onSurfaceVariant) =
    Text(text, modifier, color, style = MaterialTheme.typography.labelMedium.tabular(), maxLines = 1, overflow = TextOverflow.Ellipsis)
