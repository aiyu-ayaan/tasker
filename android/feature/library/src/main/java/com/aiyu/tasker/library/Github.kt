package com.aiyu.tasker.library

import androidx.compose.foundation.layout.Box
import com.aiyu.tasker.ui.parts.backShrink
import android.content.Intent
import android.text.format.DateUtils
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.rememberCopy
import java.time.Instant
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** As the server takes it, `REPO` in `src/shared/github.ts`. */
private val RepoPath = Regex("[\\w.-]{1,39}/[\\w.-]{1,100}")
private val RepoName = Regex("[\\w.-]{1,100}")

private fun repoName(project: String) = project.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(100).ifEmpty { "project" }

/** One project and its copy: connecting, setting up, the key and how it is doing, all on this screen. */
@Composable
fun GithubKeepScreen(state: TaskerState, projectId: String, onBack: () -> Unit) {
    val t = LocalShell.current.tasker
    val d = rememberDoing()
    // Given once after setting up, or asked for; kept over turning the screen.
    var key by rememberSaveable { mutableStateOf<String?>(null) }
    var first by rememberSaveable { mutableStateOf(false) }
    // On opening and on coming back to the app: another device may have been at it.
    LifecycleResumeEffect(Unit) {
        d.run { t.loadGithub(); null }
        onPauseOrDispose {}
    }
    val github = state.github
    val sync = github?.syncs?.find { it.projectId == projectId }
    Poll(sync?.running == true || sync?.turning == "go")
    SettingsPage(stringResource(R.string.github_keep), onBack, {
        Text(state.ws?.project(projectId)?.name.orEmpty(), style = MaterialTheme.typography.titleLarge)
        val shown = key
        when {
            github == null -> if (d.busy) Loading() else d.Say()
            shown != null -> {
                Key(shown, first, d.busy) {
                    if (!first || sync?.turning != "key") { key = null; first = false }
                    else d.run {
                        // Set up again elsewhere meanwhile, it is another key: that one has to be put away then.
                        val current = t.githubKey(projectId)
                        if (current != shown) key = current
                        else { t.githubKeySaved(projectId); key = null; first = false }
                        null
                    }
                }
                d.Say()
            }
            github.account == null -> ConnectGithub(stringResource(R.string.github_keep_lead))
            sync == null -> Setup(state, projectId) { key = it; first = it != null }
            else -> Running(sync, github.account?.login.orEmpty(), d) { it, fresh -> key = it; first = fresh }
        }
        // Only the web client turns it on and off: that takes writing every text and file anew.
        if (github != null && shown == null) Block(stringResource(R.string.github_sealing)) {
            Text(stringResource(if (t.isSealed(projectId)) R.string.github_sealing_on else R.string.github_sealing_off))
            if (state.account?.local != true) Quiet(stringResource(R.string.github_sealing_where))
        }
    })
}

@Composable
private fun Poll(active: Boolean) {
    val t = LocalShell.current.tasker
    LaunchedEffect(active) {
        while (active) {
            delay(1000)
            try { t.loadGithub() } catch (_: ApiException) { /* The next round asks again. */ }
        }
    }
}

@Composable
private fun ConnectGithub(lead: String?, again: Boolean = false) {
    val t = LocalShell.current.tasker
    if (t.state.collectAsState().value.github?.device == true) return ConnectByCode(lead, again)
    val uris = LocalUriHandler.current
    var failed by remember { mutableStateOf(false) }
    val button: @Composable () -> Unit = {
        Button({ failed = runCatching { uris.openUri(t.githubConnectUrl()) }.isFailure }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Icon(painterResource(R.drawable.ic_github), null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp))
            Text(stringResource(if (again) R.string.github_again else R.string.github_connect))
        }
        if (failed) Text(stringResource(R.string.no_browser), color = MaterialTheme.colorScheme.error)
    }
    if (lead == null) button() else Block(null) {
        Text(lead)
        Quiet(stringResource(R.string.github_asks))
        button()
    }
}

@Composable
internal fun Quiet(text: String) = Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)

@Composable
private fun Setup(state: TaskerState, projectId: String, done: (String?) -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val d = rememberDoing()
    val sealed = t.sealedTree(projectId)
    var name by rememberSaveable { mutableStateOf(repoName(state.ws?.project(projectId)?.name.orEmpty())) }
    var private by rememberSaveable { mutableStateOf(true) }
    var wanted by rememberSaveable { mutableStateOf(false) }
    var reconnect by remember { mutableStateOf(false) }
    var option by rememberSaveable { mutableIntStateOf(Times.indexOfFirst { it.first == GithubWhen() }) }
    val encrypted = sealed || wanted
    var question by rememberSaveable { mutableStateOf<String?>(null) }
    fun start(over: Boolean) {
        d.run {
            try {
                done(t.githubKeep(projectId, name.trim(), private, encrypted, Times[option].first, over))
            } catch (e: ApiException) {
                reconnect = e.reconnect
                if (e.ask != "replace") throw e
                question = e.message
            }
            null
        }
    }
    question?.let { asked ->
        Question(asked, if (encrypted) R.string.github_encrypt_go else R.string.github_replace, !d.busy, { question = null; start(true) }) { question = null }
        d.Say()
        return
    }
    Block(null) {
        OutlinedTextField(
            name, { name = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.github_repo_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium,
            isError = !RepoName.matches(name.trim()), supportingText = { Text(stringResource(R.string.github_repo_name_hint)) },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
        )
    }
    Block(stringResource(R.string.github_who)) {
        Column(Modifier.selectableGroup()) {
            Who(private, R.string.github_private, R.string.github_private_hint) { private = true }
            Who(!private, R.string.github_public, R.string.github_public_hint) { private = false }
        }
    }
    Block(null) {
        Toggle(stringResource(R.string.github_encrypt), stringResource(if (sealed) R.string.github_encrypt_fixed else R.string.github_encrypt_hint), encrypted, !sealed) { wanted = it }
    }
    if (!private && !encrypted) Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.errorContainer) {
        Row(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Rounded.Warning, null)
            Text(stringResource(R.string.github_public_warning))
        }
    }
    When(Times[option].first) { w -> option = Times.indexOfFirst { it.first == w } }
    d.Say()
    if (reconnect) ConnectGithub(null, again = true)
    Button({ start(false) }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !d.busy && RepoName.matches(name.trim())) { Text(stringResource(R.string.github_start)) }
}

/** The choices of `githubWhen` in `src/shared/github.ts`. */
private val Times = listOf(
    GithubWhen("manual") to R.string.github_when_manual,
    GithubWhen("time", hours = 1) to R.string.github_when_hour,
    GithubWhen("time", hours = 6) to R.string.github_when_six,
    GithubWhen("time", hours = 24) to R.string.github_when_day,
    GithubWhen("changes", count = 10) to R.string.github_when_10,
    GithubWhen("changes", count = 25) to R.string.github_when_25,
    GithubWhen("changes", count = 100) to R.string.github_when_100,
)

/** Only what belongs to the mode counts: the server leaves the other number out. */
private fun GithubWhen.same(o: GithubWhen) = mode == o.mode && (mode != "time" || hours == o.hours) && (mode != "changes" || count == o.count)

@Composable
private fun When(now: GithubWhen, enabled: Boolean = true, choose: (GithubWhen) -> Unit) = Block(stringResource(R.string.github_when)) {
    Column(Modifier.selectableGroup()) {
        for ((w, label) in Times) Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(w.same(now), enabled, Role.RadioButton) { choose(w) }, Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
        ) {
            RadioButton(w.same(now), null, enabled = enabled)
            Text(stringResource(label))
        }
    }
    if (now.mode == "changes") Quiet(stringResource(R.string.github_when_rest))
}

/** Asked in place of the screen, since what goes can not be brought back. */
@Composable
private fun Question(text: String, yes: Int, enabled: Boolean, replace: () -> Unit, cancel: () -> Unit) {
    Column(Modifier.backShrink(onBack = cancel), Arrangement.spacedBy(16.dp)) {
        Block(stringResource(R.string.github_replace_title)) { Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
        Button(replace, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = enabled, colors = destructive()) { Text(stringResource(yes)) }
        TextButton(cancel, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.cancel)) }
    }
}

@Composable
private fun destructive() = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError)

@Composable
private fun Who(selected: Boolean, title: Int, hint: Int, choose: () -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(selected, role = Role.RadioButton, onClick = choose), Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) {
    RadioButton(selected, null)
    Column { Text(stringResource(title)); Quiet(stringResource(hint)) }
}

@Composable
private fun Toggle(title: String, hint: String?, on: Boolean, enabled: Boolean = true, set: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(on, enabled = enabled, role = Role.Switch, onValueChange = set), Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f)) { Text(title); if (hint != null) Quiet(hint) }
    Switch(on, null, enabled = enabled)
}

/** `first`: just made, so it has to be put away before one goes on. */
@Composable
private fun Key(key: String, first: Boolean, busy: Boolean, done: () -> Unit) {
    val context = LocalContext.current
    val copy = rememberCopy()
    var saved by rememberSaveable(key) { mutableStateOf(false) }
    val share = stringResource(R.string.github_key_share)
    Block(stringResource(R.string.github_key)) {
        SelectionContainer { Text(key, style = MaterialTheme.typography.headlineSmall.copy(fontFamily = FontFamily.Monospace)) }
        Text(stringResource(R.string.github_key_warning))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton({ copy(key) }, Modifier.heightIn(min = 48.dp)) { Icon(Icons.Rounded.ContentCopy, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.copy)) }
            FilledTonalButton({ context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, key), share)) }, Modifier.heightIn(min = 48.dp)) {
                Icon(Icons.Rounded.Share, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(share)
            }
        }
        if (first) Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(saved, role = Role.Checkbox) { saved = it }, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            Checkbox(saved, null); Text(stringResource(R.string.github_key_saved))
        }
    }
    Button({ done() }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !busy && (!first || saved)) { Text(stringResource(if (first) R.string.github_done else R.string.github_hide_key)) }
}

@Composable
private fun Running(sync: GithubSync, login: String, d: Doing, showKey: (key: String?, first: Boolean) -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val uris = LocalUriHandler.current
    val stop = stringResource(R.string.github_stop)
    val stopTitle = stringResource(R.string.github_stop_title)
    val stopText = stringResource(R.string.github_stop_text)
    var question by rememberSaveable { mutableStateOf<String?>(null) }
    val turning = sync.turning
    // The server says first what becomes of the readable copy, and only the answer to that goes through.
    fun encrypt(over: Boolean) {
        d.run {
            try {
                showKey(t.githubKeep(sync.projectId, sync.repo.substringAfter('/'), sync.private, true, sync.send, over), true)
            } catch (e: ApiException) {
                if (e.ask != "replace") throw e
                question = e.message
            }
            null
        }
    }
    // Nothing else beside the question, so that it cannot be answered by another button.
    question?.let { asked ->
        Question(asked, R.string.github_encrypt_go, !d.busy, { question = null; encrypt(true) }) { question = null }
        d.Say()
        return
    }
    Block(null) {
        Text(sync.repo, style = MaterialTheme.typography.titleMedium)
        val kind = if (turning != null) null else stringResource(if (sync.encrypted) R.string.github_encrypted else R.string.github_not_encrypted)
        Quiet(listOfNotNull(stringResource(if (sync.private) R.string.github_private else R.string.github_public), kind).joinToString(" · "))
        if (turning != null) Text(stringResource(if (turning == "key") R.string.github_turning_key else R.string.github_turning_go))
        TextButton({ runCatching { uris.openUri("https://github.com/${sync.repo}") } }, Modifier.heightIn(min = 48.dp)) {
            Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.github_open))
        }
    }
    val wait = waiting(sync.waitUntil)
    Block(null) {
        val at = sync.at
        val error = sync.error
        Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(10.dp)) {
            when {
                sync.running -> { Text(stringResource(sync.both?.step?.let(::stepText) ?: R.string.github_sending)); LinearWavyProgressIndicator(Modifier.fillMaxWidth()) }
                error != null -> Text(error, color = MaterialTheme.colorScheme.error)
                turning != null -> {}
                at != null -> Text(stringResource(if (sync.changes > 0) R.string.github_sent_last else R.string.github_sent, ago(Instant.parse(at).toEpochMilli())))
                else -> Text(stringResource(R.string.github_not_sent))
            }
            if (sync.changes > 0) Text(pluralStringResource(R.plurals.github_changes, sync.changes, sync.changes))
            sync.next?.let { Quiet(stringResource(R.string.github_next, clock(Instant.parse(it).toEpochMilli()))) }
        }
        if (turning == "key") Button({ d.run { showKey(t.githubKey(sync.projectId), true); null } }, Modifier.heightIn(min = 48.dp), enabled = !d.busy) {
            Text(stringResource(R.string.github_save_key))
        }
        else if (sync.changedThere && !sync.running) Button(
            { d.run { t.githubSend(sync.projectId, replace = true); null } }, Modifier.heightIn(min = 48.dp), enabled = !d.busy && wait == 0,
            colors = destructive(),
        ) { Text(stringResource(R.string.github_replace_there)) }
        else if (sync.both?.clashes.isNullOrEmpty()) FilledTonalButton({ d.run { t.githubSend(sync.projectId); null } }, Modifier.heightIn(min = 48.dp), enabled = !d.busy && !sync.running && wait == 0) {
            Text(stringResource(if (error != null) R.string.try_again else R.string.github_send_now))
        }
        if (wait > 0 && turning != "key" && sync.both?.clashes.isNullOrEmpty()) Quiet(pluralStringResource(R.plurals.github_wait, wait, wait))
        // A stored error has no flag for this; the words of `github.reconnect` on the server are all there is.
        if (error != null && "connect again" in error) ConnectGithub(null, again = true)
    }
    if (!sync.running) sync.both?.clashes?.takeIf { it.isNotEmpty() }?.let { ClashChoices(sync.projectId, it) }
    d.Say()
    When(sync.send, enabled = !d.busy) { w -> d.run { t.githubWhen(sync.projectId, w); null } }
    if (!sync.encrypted && sync.repo.startsWith("$login/", ignoreCase = true)) OutlinedButton({ encrypt(false) }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !d.busy && !sync.running) {
        Text(stringResource(R.string.github_encrypt_this))
    }
    if (sync.encrypted && turning != "key") OutlinedButton({ d.run { showKey(t.githubKey(sync.projectId), false); null } }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !d.busy) { Text(stringResource(R.string.github_show_key)) }
    TextButton({ shell.confirm = Confirm(stopTitle, stopText, stop) { d.run { t.githubStop(sync.projectId); null } } }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !d.busy) {
        Text(stop, color = MaterialTheme.colorScheme.error)
    }
}

/** Minutes, rounded up, until the server takes the button again; counts down while the screen is open. */
@Composable
internal fun waiting(until: String?): Int {
    val t = LocalShell.current.tasker
    val end = until?.let { Instant.parse(it).toEpochMilli() } ?: 0L
    var now by remember(until) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(until) {
        if (end <= now) return@LaunchedEffect
        while (now < end) { delay(1000); now = System.currentTimeMillis() }
        try { t.loadGithub() } catch (_: ApiException) { /* The next visit asks again. */ }
    }
    return ((end - now + 59_999) / 60_000).toInt().coerceAtLeast(0)
}

@Composable
internal fun ago(at: Long): String =
    if (System.currentTimeMillis() - at < DateUtils.MINUTE_IN_MILLIS) stringResource(R.string.github_just_now)
    else DateUtils.getRelativeTimeSpanString(at, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()

@Composable
private fun clock(at: Long): String =
    DateUtils.formatDateTime(LocalContext.current, at, if (DateUtils.isToday(at)) DateUtils.FORMAT_SHOW_TIME else DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_SHOW_DATE)

/** A copy becomes a new project. */
@Composable
fun GithubRestoreScreen(state: TaskerState, onBack: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val d = rememberDoing()
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var repos by remember { mutableStateOf<List<GithubRepo>?>(null) }
    // Until then a restore that ended earlier could be taken for this one.
    var ready by remember { mutableStateOf(false) }
    val github = state.github
    val restore = github?.restore?.takeIf { ready }
    LaunchedEffect(Unit) {
        d.run {
            t.loadGithub()
            if (t.state.value.github?.restore?.let { it.projectId != null || it.error != null } == true) t.githubForgetRestore()
            ready = true
            null
        }
    }
    LaunchedEffect(github?.account?.login) { if (github?.account != null) d.run { repos = t.githubRepos(); null } }
    Poll(restore != null && restore.projectId == null && restore.error == null)
    LaunchedEffect(restore?.projectId) {
        val id = restore?.projectId ?: return@LaunchedEffect
        shell.scope.launch {
            t.openArrived(id)
            // The scene keeps its state for the next visit, which starts at the list again.
            picked = null
            query = ""
            shell.layers.clear()
            try { t.githubForgetRestore() } catch (_: ApiException) { /* Cleared the next time the screen opens. */ }
        }
    }
    val back = { if (picked != null && restore == null) picked = null else onBack() }
    val toList = Modifier.backShrink(picked != null && restore == null) { picked = null }
    Box(toList) {
        SettingsPage(stringResource(R.string.github_restore), back, {
            val chosen = picked
            when {
                github == null || !ready -> if (d.busy) Loading() else d.Say()
                github.account == null -> ConnectGithub(stringResource(R.string.github_restore_lead))
                restore != null -> Progress(restore, d)
                chosen != null -> Bring(chosen) { picked = null }
                else -> {
                    Quiet(stringResource(R.string.github_restore_lead))
                    SearchField(query, stringResource(R.string.github_find)) { query = it }
                    d.Say()
                    val all = repos
                    if (all == null) {
                        if (d.busy) Loading()
                        else {
                            ConnectGithub(null, again = true)
                            TextButton({ d.run { repos = t.githubRepos(); null } }) { Text(stringResource(R.string.try_again)) }
                        }
                    }
                    val typed = query.trim()
                    // shortcut: not lazy, so only the first 60; typing finds the rest.
                    val found = all.orEmpty().filter { it.repo.contains(typed, ignoreCase = true) }.take(60)
                    val free = RepoPath.matches(typed) && found.none { it.repo.equals(typed, ignoreCase = true) }
                    if (free || found.isNotEmpty()) Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
                        Column {
                            if (free) Line(stringResource(R.string.github_use, typed), null) { picked = typed }
                            for (r in found) Line(r.repo, listOfNotNull(stringResource(R.string.github_made_by_tasker).takeIf { r.tasker }, stringResource(if (r.private) R.string.github_private else R.string.github_public)).joinToString(" · ")) { picked = r.repo }
                        }
                    } else if (all != null) Quiet(stringResource(R.string.github_none))
                }
            }
        })
    }
}

@Composable
private fun Line(title: String, hint: String?, open: () -> Unit) = ListItem(
    { Text(title) }, Modifier.clickable(role = Role.Button, onClick = open), supportingContent = hint?.let { { Text(it) } },
    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
)

/** The key is asked for only when the server says the copy needs one. */
@Composable
private fun Bring(repo: String, other: () -> Unit) {
    val t = LocalShell.current.tasker
    val d = rememberDoing()
    var key by rememberSaveable(repo) { mutableStateOf("") }
    var asked by rememberSaveable(repo) { mutableStateOf<String?>(null) }
    var keep by rememberSaveable(repo) { mutableStateOf(t.state.value.account?.local == true) }
    var reconnect by remember { mutableStateOf(false) }
    Block(repo) {
        asked?.let { said ->
            Text(said, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            OutlinedTextField(
                key, { key = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.github_needs_key)) }, shape = MaterialTheme.shapes.medium,
                textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Monospace),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
            )
        }
        Toggle(stringResource(R.string.github_keep_after), null, keep) { keep = it }
    }
    d.Say()
    if (reconnect) ConnectGithub(null, again = true)
    Button({
        d.run {
            try {
                t.githubRestore(repo, key.trim().ifEmpty { null }, keep)
            } catch (e: ApiException) {
                reconnect = e.reconnect
                if (e.ask != "key") throw e
                asked = e.message
            }
            null
        }
    }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !d.busy && (asked == null || key.isNotBlank())) { Text(stringResource(R.string.github_restore_now)) }
    if (d.busy) Loading()
    TextButton(other, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !d.busy) { Text(stringResource(R.string.github_other)) }
}

@Composable
private fun Progress(restore: GithubRestore, d: Doing) {
    val t = LocalShell.current.tasker
    val error = restore.error
    Block(stringResource(R.string.github_restoring, restore.repo)) {
        if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
        else if (restore.total > 0) {
            LinearWavyProgressIndicator({ restore.done.toFloat() / restore.total }, Modifier.fillMaxWidth())
            Text(stringResource(R.string.github_progress, restore.done, restore.total))
        } else {
            LinearWavyProgressIndicator(Modifier.fillMaxWidth())
            Text(stringResource(R.string.github_reading))
        }
    }
    d.Say()
    if (error != null) Button({ d.run { t.githubForgetRestore(); null } }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.github_other)) }
}

/** A part of the settings: the connection, and every project kept there with the way to its own screen. */
@Composable
internal fun GithubSettings(state: TaskerState) {
    val shell = LocalShell.current
    val d = rememberDoing()
    LifecycleResumeEffect(Unit) {
        d.run { shell.tasker.loadGithub(); null }
        onPauseOrDispose {}
    }
    val github = state.github?.takeIf { it.on }
    Poll(github?.syncs?.any { it.running || it.turning == "go" } == true)
    if (github == null) return if (d.busy) Loading() else d.Say()
    if (github.account == null) ConnectGithub(stringResource(R.string.github_sync_lead)) else GithubConnection(github)
    if (github.syncs.isNotEmpty()) Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column { for (s in github.syncs) Synced(s, state.ws?.project(s.projectId)?.name) { shell.open(Layer.GithubKeep(s.projectId)) } }
    } else if (github.account != null) Quiet(stringResource(R.string.github_sync_none))
    d.Say()
}

/** [project]: null for one in the trash, which has no screen to go to. */
@Composable
private fun Synced(s: GithubSync, project: String?, open: () -> Unit) {
    val at = s.at
    val error = s.error
    val now = when {
        s.running -> stringResource(R.string.github_sending)
        error != null -> error
        s.turning != null -> stringResource(if (s.turning == "key") R.string.github_turning_key else R.string.github_turning_go)
        at != null -> stringResource(if (s.changes > 0) R.string.github_sent_last else R.string.github_sent, ago(Instant.parse(at).toEpochMilli()))
        else -> stringResource(R.string.github_not_sent)
    }
    ListItem(
        { Text(project ?: s.repo) }, if (project != null) Modifier.clickable(role = Role.Button, onClick = open) else Modifier,
        supportingContent = {
            Column {
                if (project != null) Text(s.repo)
                Text(now, color = if (error != null && !s.running) MaterialTheme.colorScheme.error else Color.Unspecified)
            }
        },
        trailingContent = { if (project != null) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
}

@Composable
private fun GithubConnection(github: Github) {
    val account = github.account ?: return
    val shell = LocalShell.current
    val d = rememberDoing()
    val title = stringResource(R.string.github_disconnect_title)
    val text = stringResource(R.string.github_disconnect_text)
    val action = stringResource(R.string.disconnect)
    Block(null) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(painterResource(R.drawable.ic_github), null)
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.github_line), style = MaterialTheme.typography.titleMedium)
                Quiet(pluralStringResource(R.plurals.github_projects, github.syncs.size, account.login, github.syncs.size))
            }
        }
        OutlinedButton({ shell.confirm = Confirm(title, text, action) { d.run { shell.tasker.githubDisconnect(); null } } }, Modifier.align(Alignment.End).heightIn(min = 48.dp), enabled = !d.busy) { Text(action) }
        d.Say()
    }
}
