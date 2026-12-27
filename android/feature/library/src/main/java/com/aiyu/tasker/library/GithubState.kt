package com.aiyu.tasker.library

import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.Layer
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.rememberCopy
import java.time.Instant
import kotlinx.coroutines.delay

/** The more urgent, the further down. */
private enum class Mood(val title: Int, val icon: ImageVector) {
    Fine(R.string.github_fine, Icons.Rounded.CloudDone),
    Pending(R.string.github_pending, Icons.Rounded.CloudQueue),
    Working(R.string.github_sending, Icons.Rounded.CloudSync),
    Trouble(R.string.github_trouble, Icons.Rounded.CloudOff),
    Ask(R.string.github_ask, Icons.Rounded.PriorityHigh),
}

private val GithubSync.mood: Mood get() = when {
    running -> Mood.Working
    !both?.clashes.isNullOrEmpty() -> Mood.Ask
    error != null -> Mood.Trouble
    changes > 0 || at == null -> Mood.Pending
    else -> Mood.Fine
}

@Composable
private fun Mood.color(): Color = MaterialTheme.colorScheme.run {
    when (this@color) { Mood.Fine, Mood.Working -> primary; Mood.Pending -> outline; Mood.Trouble -> error; Mood.Ask -> tertiary }
}

private val Steps = listOf("look" to R.string.github_short_look, "fetch" to R.string.github_short_fetch, "merge" to R.string.github_short_merge, "send" to R.string.github_short_send)

internal fun stepText(step: String): Int = when (step) {
    "look" -> R.string.github_step_look
    "fetch" -> R.string.github_step_fetch
    "merge" -> R.string.github_step_merge
    else -> R.string.github_step_send
}

/** What it is doing if it is, otherwise how it stands. */
@Composable
private fun GithubSync.title(): String = stringResource(both?.step?.takeIf { running }?.let(::stepText) ?: mood.title)

private val TaskerState.bothWays: List<GithubSync> get() = github?.syncs.orEmpty().filter { it.both != null }.sortedByDescending { it.mood }

/** How far it is, or null while that is not known. */
private val GithubSync.share: Float? get() = both?.takeIf { it.total > 0 }?.let { it.done.toFloat() / it.total }

@Composable
private fun Ring(sync: GithubSync, modifier: Modifier, icon: Modifier, width: Dp = 4.dp) {
    val color by animateColorAsState(sync.mood.color(), label = "ring")
    val share = sync.share
    val stroke = with(LocalDensity.current) { Stroke(width.toPx(), cap = StrokeCap.Round) }
    Box(modifier, Alignment.Center) {
        if (sync.running && share == null) CircularWavyProgressIndicator(Modifier.matchParentSize(), color, stroke = stroke, trackStroke = stroke)
        else {
            val shown by animateFloatAsState(if (sync.running) share ?: 0f else 1f, label = "share")
            CircularWavyProgressIndicator({ shown }, Modifier.matchParentSize(), color, stroke = stroke, trackStroke = stroke, amplitude = { if (sync.running) 1f else 0f })
        }
        Crossfade(if (!sync.running) sync.mood.icon else when (sync.both?.step) { "fetch" -> Icons.Rounded.CloudDownload; "send" -> Icons.Rounded.CloudUpload; else -> Icons.Rounded.CloudSync }, label = "icon") {
            Icon(it, null, icon, color)
        }
    }
}

/** The sync with GitHub in the top bar, where the app works for one person alone; a tap tells the rest. Asks as long as it is seen. */
@Composable
fun SyncRing(state: TaskerState) {
    if (state.account?.local != true) return
    val shell = LocalShell.current
    val t = shell.tasker
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) {
        owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
            // Back in front: another device may have been at it meanwhile.
            t.githubDue()
            while (true) {
                try { t.loadGithub() } catch (_: ApiException) { /* The next round asks again. */ }
                delay(if (t.state.value.github?.syncs.orEmpty().any { it.running }) 500 else 4000)
            }
        }
    }
    val sync = state.bothWays.firstOrNull() ?: return
    val hint = "${stringResource(R.string.github_sync)}: ${sync.title()}"
    IconButton({ shell.open(Layer.GithubState) }, Modifier.semantics { contentDescription = hint }) { Ring(sync, Modifier.size(32.dp), Modifier.size(18.dp), 2.5.dp) }
}

/** What the sync is doing, what it needs to know, and what it changed the last time. */
@Composable
fun GithubStateSheet(state: TaskerState, onClose: () -> Unit) {
    val syncs = state.bothWays
    LaunchedEffect(syncs.isEmpty()) { if (syncs.isEmpty()) onClose() }
    Sheet(stringResource(R.string.github_sync), onClose) {
        for (sync in syncs) key(sync.projectId) { One(state, sync, onClose) }
    }
}

@Composable
private fun One(state: TaskerState, sync: GithubSync, onClose: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val d = rememberDoing()
    val wait = waiting(sync.waitUntil)
    val clashes = sync.both?.clashes.orEmpty()
    Column(Modifier.fillMaxWidth().animateContentSize(), Arrangement.spacedBy(16.dp)) {
        Surface(shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
            Column(Modifier.fillMaxWidth().padding(20.dp), Arrangement.spacedBy(20.dp)) {
                Row(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(20.dp), Alignment.CenterVertically) {
                    Ring(sync, Modifier.size(72.dp), Modifier.size(32.dp))
                    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                        Text(sync.title(), style = MaterialTheme.typography.titleLarge)
                        Text(state.ws?.project(sync.projectId)?.name ?: sync.repo, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val at = sync.at
                        Quiet(
                            when {
                                sync.running && sync.share != null -> stringResource(R.string.github_progress, sync.both!!.done, sync.both!!.total)
                                sync.changes > 0 -> pluralStringResource(R.plurals.github_changes, sync.changes, sync.changes)
                                at != null -> stringResource(R.string.github_sent_last, ago(Instant.parse(at).toEpochMilli()))
                                else -> stringResource(R.string.github_not_sent)
                            },
                        )
                    }
                }
                if (sync.running) StepBar(sync)
                if (!sync.running && sync.error != null && clashes.isEmpty()) Text(sync.error!!, color = MaterialTheme.colorScheme.error)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (clashes.isEmpty()) Button({ d.run { t.githubSend(sync.projectId); null } }, Modifier.weight(1f).heightIn(min = 48.dp), enabled = !d.busy && !sync.running && wait == 0) {
                        Text(stringResource(if (sync.error != null) R.string.try_again else R.string.github_send_now))
                    }
                    FilledTonalButton({ onClose(); shell.open(Layer.GithubKeep(sync.projectId)) }, Modifier.weight(1f).heightIn(min = 48.dp)) { Text(stringResource(R.string.github_options)) }
                }
                if (wait > 0 && clashes.isEmpty() && !sync.running) Quiet(pluralStringResource(R.plurals.github_wait, wait, wait))
                d.Say()
            }
        }
        if (!sync.running && clashes.isNotEmpty()) ClashChoices(sync.projectId, clashes)
        val files = sync.both?.files.orEmpty()
        Files(R.string.github_files_in, files.filter { it.way == "in" })
        Files(R.string.github_files_out, files.filter { it.way == "out" })
    }
}

/** The four steps side by side: what is done is full, what goes on moves. */
@Composable
private fun StepBar(sync: GithubSync) {
    val now = Steps.indexOfFirst { it.first == sync.both?.step }
    Row(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(8.dp)) {
        Steps.forEachIndexed { i, (_, label) ->
            Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
                val share = sync.share
                val bar = Modifier.fillMaxWidth()
                if (i == now && share == null) LinearProgressIndicator(bar) else LinearProgressIndicator({ if (i < now) 1f else if (i == now) share ?: 0f else 0f }, bar, drawStopIndicator = {})
                Text(stringResource(label), color = if (i == now) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

private const val SHOWN = 30

@Composable
private fun Files(title: Int, files: List<GithubFile>) {
    if (files.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(stringResource(title), Modifier.padding(start = 4.dp, bottom = 6.dp).semantics { heading() }, MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall)
        Column(Modifier.clip(MaterialTheme.shapes.large), Arrangement.spacedBy(2.dp)) {
            for (f in files.take(SHOWN)) {
                val (icon, tint, on) = MaterialTheme.colorScheme.run {
                    when (f.what) { "added" -> Triple(Icons.Rounded.Add, primaryContainer, onPrimaryContainer); "removed" -> Triple(Icons.Rounded.Delete, errorContainer, onErrorContainer); else -> Triple(Icons.Rounded.Edit, secondaryContainer, onSecondaryContainer) }
                }
                Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(horizontal = 16.dp, vertical = 10.dp).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                    Box(Modifier.size(32.dp).background(tint, CircleShape), Alignment.Center) { Icon(icon, null, Modifier.size(18.dp), on) }
                    Column(Modifier.weight(1f)) {
                        Text(f.name.ifEmpty { stringResource(R.string.github_empty) }, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(
                            stringResource(when (f.what) { "added" -> R.string.github_file_added; "removed" -> if (f.way == "in") R.string.github_file_trashed else R.string.github_file_removed; else -> R.string.github_file_changed }),
                            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
        }
        if (files.size > SHOWN) Text(pluralStringResource(R.plurals.github_files_more, files.size - SHOWN, files.size - SHOWN), Modifier.padding(start = 4.dp, top = 6.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun columnName(column: String): String = when (column) {
    "title", "name" -> stringResource(R.string.github_column_title)
    "desc" -> stringResource(R.string.github_column_text)
    "status" -> stringResource(R.string.github_column_status)
    else -> column.removeSuffix("_id").replace('_', ' ')
}

/** The same thing was changed on two devices: which one stays. */
@Composable
internal fun ClashChoices(projectId: String, clashes: List<GithubClash>) {
    val t = LocalShell.current.tasker
    val d = rememberDoing()
    val picked = remember(clashes.map { it.key }) { mutableStateMapOf<String, String>() }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(stringResource(R.string.github_clash_lead))
        for (c in clashes) Column(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp)) {
            Text(listOfNotNull(c.name.ifEmpty { null }, c.column?.let { columnName(it) }).joinToString(": "), style = MaterialTheme.typography.titleMedium)
            for ((side, label, value) in listOf(Triple("mine", R.string.github_mine, c.mine), Triple("theirs", R.string.github_theirs, c.theirs))) {
                val on = picked[c.key] == side
                Surface(
                    Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).selectable(on, !d.busy, Role.RadioButton) { picked[c.key] = side }, MaterialTheme.shapes.large,
                    if (on) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
                    border = BorderStroke(if (on) 2.dp else 1.dp, if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant),
                ) {
                    Row(Modifier.padding(16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                        RadioButton(on, null)
                        Column(Modifier.weight(1f)) {
                            Text(stringResource(label), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
                            Text(
                                if (c.column == null) stringResource(if (value == null) R.string.github_was_deleted else R.string.github_was_changed) else value.orEmpty().ifEmpty { stringResource(R.string.github_empty) },
                                maxLines = 6, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
        d.Say()
        Button({ d.run { t.githubAnswer(projectId, picked.toMap()); null } }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !d.busy && clashes.all { it.key in picked }) { Text(stringResource(R.string.github_answer)) }
    }
}

/** GitHub gives a code, the person types it there, and the server asks until they have. */
@Composable
internal fun ConnectByCode(lead: String?, again: Boolean) {
    val t = LocalShell.current.tasker
    val uris = LocalUriHandler.current
    val copy = rememberCopy()
    val d = rememberDoing()
    var code by rememberSaveable { mutableStateOf<String?>(null) }
    var url by rememberSaveable { mutableStateOf("") }
    var every by rememberSaveable { mutableIntStateOf(5) }
    var failed by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(code) {
        while (code != null) {
            delay(every * 1000L)
            try {
                if (!t.githubPollCode()) code = null
            } catch (e: ApiException) {
                // Without a connection for a moment the code still counts.
                if (e.status != 0) { failed = e.message; code = null }
            }
        }
    }
    val shown = code
    Block(null) {
        if (shown == null) {
            if (lead != null) { Text(lead); Quiet(stringResource(R.string.github_asks)) }
            Button({ failed = null; d.run { t.githubStartCode()?.let { url = it.url; every = it.interval.coerceAtLeast(1); code = it.userCode }; null } }, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !d.busy) {
                Icon(androidx.compose.ui.res.painterResource(R.drawable.ic_github), null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp))
                Text(stringResource(if (again) R.string.github_again else R.string.github_connect))
            }
            failed?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            d.Say()
        } else {
            Text(stringResource(R.string.github_code_lead))
            val spoken = stringResource(R.string.github_code_label, shown.toList().joinToString(" "))
            SelectionContainer {
                Text(
                    shown, Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.shapes.large).padding(vertical = 24.dp, horizontal = 12.dp).semantics { contentDescription = spoken },
                    MaterialTheme.colorScheme.onPrimaryContainer, textAlign = TextAlign.Center, maxLines = 1, style = MaterialTheme.typography.headlineLarge.copy(fontFamily = FontFamily.Monospace, letterSpacing = 3.sp),
                )
            }
            Button({ copy(shown); if (runCatching { uris.openUri(url) }.isFailure) failed = url }, Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
                Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.github_code_open))
            }
            failed?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Row(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                LoadingIndicator(Modifier.size(28.dp)); Quiet(stringResource(R.string.github_code_wait))
            }
            TextButton({ code = null }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.cancel)) }
        }
    }
}
