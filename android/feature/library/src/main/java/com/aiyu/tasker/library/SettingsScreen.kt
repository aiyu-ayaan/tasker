package com.aiyu.tasker.library

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.seal.KeyState
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive

private val Fonts = listOf("jetbrains" to "JetBrains Mono", "plex" to "IBM Plex Sans", "grotesk" to "Space Grotesk", "literata" to "Literata")
private val Themes = listOf("system" to R.string.theme_system, "light" to R.string.theme_light, "dark" to R.string.theme_dark)

@Composable
fun SettingsScreen(state: TaskerState, onBack: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val account = state.account
    Scaffold(topBar = { TopAppBar({ Text(stringResource(R.string.settings)) }, navigationIcon = { IconButton(onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) } }) }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Column(Modifier.widthIn(max = 640.dp), Arrangement.spacedBy(16.dp)) {
                if (account != null) Profile(account) else {
                    var guest by remember { mutableStateOf(t.guestName) }
                    Block(stringResource(R.string.your_name)) { OutlinedTextField(guest, { guest = it; t.setGuestName(it) }, Modifier.fillMaxWidth(), singleLine = true, shape = MaterialTheme.shapes.medium, supportingText = { Text(stringResource(R.string.guest_name_hint)) }) }
                }
                Block(stringResource(R.string.appearance)) {
                    Choice(Themes.map { it.first to stringResource(it.second) }, state.settings.theme) { t.setSettings(mapOf("theme" to JsonPrimitive(it))) }
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(stringResource(R.string.heading_titles)); Small(stringResource(R.string.heading_titles_hint)) }
                        Switch(state.settings.headingTitles, { t.setSettings(mapOf("headingTitles" to JsonPrimitive(it))) })
                    }
                    Text(stringResource(R.string.font))
                    Choice(Fonts + ("system" to stringResource(R.string.theme_system)), state.settings.font) { t.setSettings(mapOf("font" to JsonPrimitive(it))) }
                }
                if (account != null) {
                    Encryption(state)
                    Password()
                    Tokens()
                    if (account.admin) { ImageSettings(state); People(account) }
                    Codecks()
                }
                Block((state.phase as? Phase.Open)?.server.orEmpty()) {
                    if (account != null) FilledTonalButton({ onBack(); t.signOut() }) { Icon(Icons.Rounded.Logout, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.sign_out)) }
                    TextButton({ onBack(); t.forgetServer() }) { Text(stringResource(R.string.other_server)) }
                }
            }
        }
    }
}

@Composable
private fun Block(title: String, content: @Composable ColumnScope.() -> Unit) = Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
    Column(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(10.dp)) { Text(title, style = MaterialTheme.typography.titleMedium); content() }
}

@Composable
private fun Choice(all: List<Pair<String, String>>, value: String, set: (String) -> Unit) = Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
    all.forEachIndexed { i, (id, name) ->
        ToggleButton(id == value, { set(id) }, shapes = when (i) { 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes(); all.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes(); else -> ButtonGroupDefaults.connectedMiddleButtonShapes() }) { Text(name) }
    }
}

/** Runs [what] and keeps what it says or what went wrong. */
private class Doing(val run: (suspend () -> String?) -> Unit, val busy: Boolean, val said: String?, val failed: Boolean) {
    @Composable fun Say() { if (said != null) Text(said, color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary) }
}

@Composable
private fun rememberDoing(): Doing {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    return Doing({ what -> scope.launch { busy = true; try { said = what(); failed = false } catch (e: ApiException) { said = e.message; failed = true } finally { busy = false } } }, busy, said, failed)
}

@Composable
private fun Profile(a: Account) {
    val t = LocalShell.current.tasker
    var name by remember(a.name) { mutableStateOf(a.name) }
    var avatar by remember(a.avatar) { mutableStateOf(a.avatar) }
    val d = rememberDoing()
    val saved = stringResource(R.string.saved)
    Block(stringResource(R.string.profile)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(avatar, { avatar = it.take(16) }, Modifier.width(104.dp), label = { Text(stringResource(R.string.avatar), maxLines = 1) }, singleLine = true, shape = MaterialTheme.shapes.medium)
            OutlinedTextField(name, { name = it }, Modifier.weight(1f), label = { Text(stringResource(R.string.your_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium)
        }
        Small(a.email)
        d.Say()
        if (name != a.name || avatar != a.avatar) Button({ d.run { t.updateAccount(name.trim(), avatar.trim()); saved } }, enabled = !d.busy) { Text(stringResource(R.string.save)) }
    }
}

/** The recovery key: made once, shown again, or entered on a new device. */
@Composable
private fun Encryption(state: TaskerState) {
    val t = LocalShell.current.tasker
    val copy = rememberCopy()
    var now by remember { mutableStateOf<KeyState?>(null) }
    var shown by remember { mutableStateOf<String?>(null) }
    val d = rememberDoing()
    LaunchedEffect(state.locked) { try { now = t.keyState() } catch (_: ApiException) { } }
    Block(stringResource(R.string.seal_title)) {
        d.Say()
        when (now) {
            null -> {}
            KeyState.None -> {
                Small(stringResource(R.string.seal_none_hint))
                Button({ d.run { shown = t.createRecoveryKey(); now = KeyState.Ready; null } }, enabled = !d.busy) { Text(stringResource(R.string.seal_create)) }
            }
            KeyState.Locked -> RecoveryKeyField { now = KeyState.Ready }
            KeyState.Ready -> {
                val key = shown
                if (key == null) TextButton({ shown = t.recoveryKey }) { Text(stringResource(R.string.seal_show)) } else {
                    Small(stringResource(R.string.seal_write_down))
                    Text(key, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
                    FilledTonalButton({ copy(key) }) { Text(stringResource(R.string.seal_copy_key)) }
                }
            }
        }
    }
}

@Composable
private fun RecoveryKeyField(onOpen: () -> Unit) {
    val t = LocalShell.current.tasker
    var key by remember { mutableStateOf("") }
    val d = rememberDoing()
    val wrong = stringResource(R.string.seal_wrong)
    Small(stringResource(R.string.seal_locked_hint))
    OutlinedTextField(key, { key = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.seal_your_key)) }, shape = MaterialTheme.shapes.medium, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
    d.Say()
    Button({ d.run { if (t.enterRecoveryKey(key)) { onOpen(); null } else throw ApiException(wrong, 0) } }, enabled = !d.busy && key.isNotBlank()) { Text(stringResource(R.string.seal_unlock)) }
}

/** Says why everything in a project is called "Encrypted", and takes the key. */
@Composable
fun UnlockDialog(state: TaskerState, onClose: () -> Unit) = AlertDialog(
    onClose, { TextButton(onClose) { Text(stringResource(R.string.seal_later)) } }, title = { Text(stringResource(R.string.seal_title)) },
    text = { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { if (state.account == null) Text(stringResource(R.string.seal_locked_guest)) else RecoveryKeyField(onClose) } },
)

@Composable
private fun Password() {
    val t = LocalShell.current.tasker
    var open by remember { mutableStateOf(false) }
    var old by remember { mutableStateOf("") }
    var new by remember { mutableStateOf("") }
    val d = rememberDoing()
    val done = stringResource(R.string.password_changed)
    Block(stringResource(R.string.password)) {
        d.Say()
        if (!open) TextButton({ open = true }) { Text(stringResource(R.string.change_password)) } else {
            Secret(old, stringResource(R.string.password_now)) { old = it }
            Secret(new, stringResource(R.string.password_new)) { new = it }
            Button({ d.run { t.api.changePassword(old, new); old = ""; new = ""; open = false; done } }, enabled = !d.busy && old.isNotEmpty() && new.length >= 8) { Text(stringResource(R.string.change_password)) }
        }
    }
}

@Composable
private fun Secret(value: String, label: String, set: (String) -> Unit) = OutlinedTextField(value, set, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true, shape = MaterialTheme.shapes.medium, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))

@Composable
private fun Tokens() {
    val api = LocalShell.current.tasker.api
    var list by remember { mutableStateOf<List<ApiToken>>(emptyList()) }
    var name by remember { mutableStateOf("") }
    var fresh by remember { mutableStateOf<String?>(null) }
    val d = rememberDoing()
    val copy = rememberCopy()
    LaunchedEffect(Unit) { d.run { list = api.tokens(); null } }
    Block(stringResource(R.string.tokens)) {
        Text(stringResource(R.string.tokens_hint), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        for (k in list) Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(k.name); Small(k.hint + (k.lastUsedAt?.let { ", " + stringResource(R.string.last_used, dateOf(it)) } ?: "")) }
            IconButton({ d.run { api.revokeToken(k.id); list = api.tokens(); null } }) { Icon(Icons.Rounded.Delete, stringResource(R.string.revoke, k.name)) }
        }
        fresh?.let { token ->
            Text(stringResource(R.string.token_once), color = MaterialTheme.colorScheme.tertiary)
            Row(verticalAlignment = Alignment.CenterVertically) { Text(token, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall); IconButton({ copy(token) }) { Icon(Icons.Rounded.ContentCopy, stringResource(R.string.copy)) } }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(name, { name = it }, Modifier.weight(1f), placeholder = { Text(stringResource(R.string.token_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium)
            FilledTonalButton({ d.run { fresh = api.createToken(name.trim()).token; name = ""; list = api.tokens(); null } }, enabled = !d.busy && name.isNotBlank()) { Text(stringResource(R.string.create)) }
        }
        d.Say()
    }
}

@Composable
private fun ImageSettings(state: TaskerState) {
    val t = LocalShell.current.tasker
    val s = state.settings
    @Composable fun field(label: String, key: String, value: String, number: IntRange?) {
        Column { Small(label); Surface(shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.surfaceContainerHigh) { Box(Modifier.padding(12.dp)) {
            TitleField(value, label, true, key, style = MaterialTheme.typography.bodyLarge, single = true) { v ->
                if (number == null) { if (v.isNotEmpty()) t.setSettings(mapOf(key to JsonPrimitive(v))) } else v.toIntOrNull()?.let { t.setSettings(mapOf(key to JsonPrimitive(it.coerceIn(number)))) }
            }
        } } }
    }
    Block(stringResource(R.string.images_server)) {
        field(stringResource(R.string.image_kb), "imageMaxKb", s.imageMaxKb.toString(), 50..5000)
        field(stringResource(R.string.image_edge), "imageMaxEdge", s.imageMaxEdge.toString(), 400..8000)
        field(stringResource(R.string.folder_design), "designImageFolder", s.designImageFolder, null)
        field(stringResource(R.string.folder_cover), "coverImageFolder", s.coverImageFolder, null)
    }
}

@Composable
private fun People(me: Account) {
    val api = LocalShell.current.tasker.api
    var list by remember { mutableStateOf<List<Account>>(emptyList()) }
    val d = rememberDoing()
    val copy = rememberCopy()
    val copied = stringResource(R.string.reset_copied)
    LaunchedEffect(Unit) { d.run { list = api.users(); null } }
    Block(stringResource(R.string.people)) {
        for (p in list) Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Avatar(p.avatar.ifEmpty { p.name.take(1) }); Column(Modifier.weight(1f)) { Text(p.name); Small(p.email) }
            if (p.id != me.id) TextButton({ d.run { copy(api.createResetLink(p.id)); copied } }) { Text(stringResource(R.string.reset_link)) }
        }
        d.Say()
    }
}

@Composable
private fun Codecks() {
    val shell = LocalShell.current
    val context = LocalContext.current
    var csv by remember { mutableStateOf<List<String>>(emptyList()) }
    var found by remember { mutableStateOf<CodecksSummary?>(null) }
    var refs by remember { mutableStateOf<CodecksRefsResult?>(null) }
    val d = rememberDoing()
    val imported = stringResource(R.string.imported)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) d.run {
            csv = withContext(Dispatchers.IO) { uris.map { u -> context.contentResolver.openInputStream(u)?.use { it.readBytes().decodeToString() }.orEmpty() } }
            found = shell.tasker.api.importCodecks(csv.first(), true); refs = null; null
        }
    }
    Block(stringResource(R.string.codecks)) {
        Text(stringResource(R.string.codecks_hint), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        TextButton({ pick.launch(arrayOf("text/*", "application/csv", "application/octet-stream")) }) { Text(stringResource(R.string.choose_csv)) }
        found?.let { f ->
            Text(stringResource(R.string.codecks_found, f.projects.joinToString(), f.tasks, f.subtasks, f.docs))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button({ d.run { for (c in csv) shell.tasker.api.importCodecks(c, false); found = null; shell.tasker.reload(); imported } }, enabled = !d.busy) { Text(stringResource(R.string.import_now)) }
                OutlinedButton({ d.run { refs = shell.tasker.api.convertCodecksRefs(csv, true); null } }, enabled = !d.busy) { Text(stringResource(R.string.convert_refs)) }
            }
        }
        refs?.let { r ->
            Text(stringResource(R.string.refs_found, r.texts.sumOf { it.changes.size }, r.texts.size))
            if (r.texts.isNotEmpty()) Button({ d.run { shell.tasker.api.convertCodecksRefs(csv, false); refs = null; shell.tasker.reload(); imported } }, enabled = !d.busy) { Text(stringResource(R.string.convert_refs)) }
        }
        d.Say()
    }
}
