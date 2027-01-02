package com.aiyu.tasker.library

import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.Layer.SettingsPart.Part
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive

private val Fonts = listOf("jetbrains" to "JetBrains Mono", "plex" to "IBM Plex Sans", "grotesk" to "Space Grotesk", "literata" to "Literata")
private val Themes = listOf("system" to R.string.theme_system, "light" to R.string.theme_light, "dark" to R.string.theme_dark)

/** Where an entry leads, and whether that is the page beside the list. */
private class Goes(val on: Boolean, val go: () -> Unit)

/**
 * The list of the settings, as the system has it: every entry leads to a screen with its options.
 * [marked]: the page that stands beside the list on a wide screen; choosing another one takes its place.
 */
@Composable
fun SettingsScreen(state: TaskerState, onBack: () -> Unit, marked: Layer? = null) {
    val shell = LocalShell.current
    val account = state.account
    fun to(layer: Layer) = Goes(marked == layer || layer == Layer.SettingsPart(Part.Profile) && (marked as? Layer.SettingsPart)?.behindProfile == true) {
        if (marked != null) shell.layers.removeAll { it is Layer.SettingsPart || it == Layer.About }
        shell.open(layer)
    }
    fun to(part: Part) = to(Layer.SettingsPart(part))
    SettingsPage(stringResource(R.string.settings), onBack, {
        Group {
            if (account != null) Entry(account.name.ifEmpty { account.email }, if (account.local) stringResource(R.string.on_device_name) else account.email, { Avatar(account.avatar.ifEmpty { account.name.take(1) }, size = 48.dp) }, to(Part.Profile))
            else Entry(stringResource(R.string.your_name), stringResource(R.string.guest_name_hint), Icons.Rounded.Person, to(Part.Profile))
        }
        Group {
            val context = LocalContext.current
            val shown = LocalConfiguration.current.locales[0]
            val currentLanguage = remember(shown) { AppLocale.current(context) }
            val languageHint = if (currentLanguage.isEmpty()) stringResource(R.string.theme_system) else AppLocale.nativeName(currentLanguage)
            Entry(stringResource(R.string.appearance), stringResource(R.string.appearance_hint), Icons.Rounded.Palette, to(Part.Appearance))
            Entry(stringResource(R.string.language), languageHint, Icons.Rounded.Language, to(Part.Language))
            if (account != null) {
                val asks = state.agents?.pending?.size ?: 0
                // The server in this app answers to this app only.
                if (!account.local) {
                    if (state.agents == null) Entry(stringResource(R.string.tokens), stringResource(R.string.tokens_short), Icons.Rounded.Key, to(Part.Tokens))
                    else Entry(stringResource(R.string.agents), if (asks > 0) pluralStringResource(R.plurals.agents_waiting, asks, asks) else stringResource(R.string.agents_short), { BadgedBox({ if (asks > 0) Badge { Text(asks.toString()) } }) { Icon(Icons.Rounded.SmartToy, null) } }, to(Part.Tokens))
                }
                if (state.github?.on == true) Entry(stringResource(R.string.github_sync), stringResource(R.string.github_sync_hint), Icons.Rounded.CloudSync, to(Part.Github))
                Entry(stringResource(R.string.codecks), stringResource(R.string.codecks_short), Icons.Rounded.FileUpload, to(Part.Import))
            }
        }
        Group {
            if (account?.local == true) Entry(stringResource(R.string.on_device), stringResource(R.string.on_device_short), Icons.Rounded.PhoneAndroid, to(Part.Server))
            else Entry(stringResource(if (account != null) R.string.server_sign_out else R.string.server), (state.phase as? Phase.Open)?.server.orEmpty(), Icons.Rounded.Dns, to(Part.Server))
            if (account != null && state.boot?.dwell != null) Entry(stringResource(R.string.usage), stringResource(R.string.usage_hint), Icons.Rounded.Feedback, to(Part.Usage))
            Entry(stringResource(R.string.updates), stringResource(R.string.updates_hint), Icons.Rounded.SystemUpdate, to(Part.Updates))
            Entry(stringResource(R.string.about), stringResource(R.string.about_hint), Icons.Rounded.Info, to(Layer.About))
        }
    })
}

/** The other ways in and the password, below the form. */
@Composable
private fun SignInWays(account: Account, known: Connections?) {
    val shell = LocalShell.current
    fun to(part: Part) = Goes(false) { shell.open(Layer.SettingsPart(part)) }
    if (!account.local && (known == null || known.password || hasConnections(known))) Group {
        if (known != null && hasConnections(known)) Entry(stringResource(R.string.connected), providerNames(known), Icons.Rounded.Link, to(Part.Connected))
        if (known?.password != false) Entry(stringResource(R.string.password), stringResource(R.string.password_hint), Icons.Rounded.Lock, to(Part.Password))
    }
}

/** One entry of the list. */
@Composable
fun SettingsPartScreen(state: TaskerState, part: Part, onBack: (() -> Unit)?) {
    val account = state.account
    val title = when (part) {
        Part.Profile -> if (account != null) R.string.profile else R.string.your_name
        Part.EditProfile -> R.string.profile_edit
        Part.Connected -> R.string.connected
        Part.Password -> R.string.password
        Part.Appearance -> R.string.appearance
        Part.Language -> R.string.language
        Part.Tokens -> if (state.agents == null) R.string.tokens else R.string.agents
        Part.Github -> R.string.github_sync
        Part.Import -> R.string.codecks
        Part.Usage -> R.string.usage
        Part.Updates -> R.string.updates
        Part.Server -> if (account?.local == true) R.string.on_device else if (account != null) R.string.server_sign_out else R.string.server
    }
    SettingsPage(stringResource(title), onBack, {
        when (part) {
            Part.Profile -> if (account != null) ProfilePage(state, account) else GuestName()
            Part.EditProfile -> if (account != null) {
                EditProfile(account, state.connections)
                SignInWays(account, state.connections)
            }
            Part.Connected -> Connected(state.connections)
            Part.Password -> Password()
            Part.Appearance -> Appearance(state.settings)
            Part.Language -> Language()
            Part.Tokens -> state.agents.let { if (it == null) Tokens() else Agents(state, it) }
            Part.Github -> GithubSettings(state)
            Part.Import -> Codecks()
            Part.Usage -> Group { UsageSettings(state) }
            Part.Updates -> UpdateBlock()
            Part.Server -> Server(state)
        }
    })
}

/** Entries that belong together, on one surface. */
@Composable
private fun Group(content: @Composable ColumnScope.() -> Unit) = Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) { Column(content = content) }

@Composable
private fun Entry(title: String, hint: String, icon: ImageVector, to: Goes) = Entry(title, hint, { Icon(icon, null) }, to)

@Composable
private fun Entry(title: String, hint: String, leading: @Composable () -> Unit, to: Goes) = ListItem(
    { Text(title) }, Modifier.semantics { selected = to.on }.clickable(role = Role.Button, onClick = to.go), supportingContent = { Text(hint) }, leadingContent = leading,
    trailingContent = { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null) }, colors = ListItemDefaults.colors(containerColor = if (to.on) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent),
)

/** Typed or fetched in a part of the settings: it stays when the part moves between one screen and two. */
@Composable
internal fun <T> kept(part: Part, name: String, first: T): MutableState<T> = LocalShell.current.draft(Layer.SettingsPart(part), name, first)

@Composable
private fun GuestName() {
    val t = LocalShell.current.tasker
    var name by remember { mutableStateOf(t.guestName) }
    OutlinedTextField(name, { name = it; t.setGuestName(it) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.your_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium, supportingText = { Text(stringResource(R.string.guest_name_hint)) })
}

@Composable
private fun Server(state: TaskerState) {
    val shell = LocalShell.current
    val t = shell.tasker
    if (state.account?.local == true) return Block(stringResource(R.string.about_single_user)) {
        Text(stringResource(R.string.on_device_hint), color = MaterialTheme.colorScheme.onSurfaceVariant)
        FilledTonalButton({ shell.layers.clear(); t.forgetServer() }) { Text(stringResource(R.string.on_device_leave)) }
    }
    Block((state.phase as? Phase.Open)?.server.orEmpty()) {
        state.account?.let { a ->
            Text(stringResource(R.string.signed_in_as, a.email), color = MaterialTheme.colorScheme.onSurfaceVariant)
            FilledTonalButton(rememberSignOut(state) { shell.layers.clear() }) { Icon(Icons.AutoMirrored.Rounded.Logout, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.sign_out)) }
        }
        TextButton({ shell.layers.clear(); t.forgetServer() }) { Text(stringResource(R.string.other_server)) }
    }
}

@Composable
private fun Appearance(settings: Settings) {
    val t = LocalShell.current.tasker
    Block(stringResource(R.string.theme)) { Choice(Themes.map { it.first to stringResource(it.second) }, settings.theme) { t.setSettings(mapOf("theme" to JsonPrimitive(it))) } }
    Block(stringResource(R.string.font)) {
        Column(Modifier.selectableGroup()) {
            for ((id, name) in Fonts + ("system" to stringResource(R.string.theme_system))) Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(id == settings.font, role = Role.RadioButton) { t.setSettings(mapOf("font" to JsonPrimitive(id))) },
                Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
            ) { RadioButton(id == settings.font, null); Text(name) }
        }
    }
    Group {
        ListItem(
            { Text(stringResource(R.string.heading_titles)) }, Modifier.toggleable(settings.headingTitles, role = Role.Switch) { t.setSettings(mapOf("headingTitles" to JsonPrimitive(it))) },
            supportingContent = { Text(stringResource(R.string.heading_titles_hint)) }, trailingContent = { Switch(settings.headingTitles, null) }, colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        )
    }
}

@Composable
private fun Language() {
    val activity = LocalActivity.current
    val context = LocalContext.current
    val shown = LocalConfiguration.current.locales[0]
    val current = remember(shown) { AppLocale.current(context) }
    Block(null) {
        Column(Modifier.selectableGroup()) {
            for (tag in listOf("") + AppLocale.tags) {
                val native = if (tag.isEmpty()) stringResource(R.string.theme_system) else AppLocale.nativeName(tag)
                val translated = if (tag.isEmpty()) null else java.util.Locale.forLanguageTag(tag).getDisplayName(shown).takeIf { !it.equals(native, ignoreCase = true) }
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(tag == current, role = Role.RadioButton) { if (tag != current) activity?.let { AppLocale.set(it, tag) } },
                    Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
                ) {
                    RadioButton(tag == current, null)
                    Column {
                        Text(native)
                        if (translated != null) Text(translated, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
internal fun Block(title: String?, content: @Composable ColumnScope.() -> Unit) = Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
    Column(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(10.dp)) { if (title != null) Text(title, style = MaterialTheme.typography.titleMedium); content() }
}

@Composable
private fun Choice(all: List<Pair<String, String>>, value: String, set: (String) -> Unit) = Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
    all.forEachIndexed { i, (id, name) ->
        ToggleButton(id == value, { set(id) }, shapes = when (i) { 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes(); all.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes(); else -> ButtonGroupDefaults.connectedMiddleButtonShapes() }) { Text(name) }
    }
}

/** Runs [what] and keeps what it says or what went wrong. */
internal class Doing(val run: (suspend () -> String?) -> Unit, val busy: Boolean, val said: String?, val failed: Boolean) {
    @Composable fun Say() { if (said != null) Text(said, color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary) }
}

@Composable
internal fun rememberDoing(): Doing {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    return Doing({ what -> scope.launch { busy = true; try { said = what(); failed = false } catch (e: ApiException) { said = e.message; failed = true } finally { busy = false } } }, busy, said, failed)
}

@Composable
private fun Password() {
    val t = LocalShell.current.tasker
    var old by kept(Part.Password, "old", "")
    var new by kept(Part.Password, "new", "")
    val d = rememberDoing()
    val done = stringResource(R.string.password_changed)
    Secret(old, stringResource(R.string.password_now)) { old = it }
    Secret(new, stringResource(R.string.password_new)) { new = it }
    d.Say()
    Button({ d.run { t.api.changePassword(old, new); old = ""; new = ""; done } }, enabled = !d.busy && old.isNotEmpty() && new.length >= 8) { Text(stringResource(R.string.change_password)) }
}

@Composable
private fun Secret(value: String, label: String, set: (String) -> Unit) = OutlinedTextField(value, set, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true, shape = MaterialTheme.shapes.medium, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))

@Composable
private fun Tokens() {
    val api = LocalShell.current.tasker.api
    var list by remember { mutableStateOf<List<ApiToken>>(emptyList()) }
    var name by kept(Part.Tokens, "name", "")
    var fresh by kept<String?>(Part.Tokens, "fresh", null)
    val d = rememberDoing()
    val copy = rememberCopy()
    LaunchedEffect(Unit) { d.run { list = api.tokens(); null } }
    Block(null) {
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
private fun Codecks() {
    val shell = LocalShell.current
    val context = LocalContext.current
    var csv by kept(Part.Import, "csv", emptyList<String>())
    var found by kept<CodecksSummary?>(Part.Import, "found", null)
    var refs by kept<CodecksRefsResult?>(Part.Import, "refs", null)
    val d = rememberDoing()
    val imported = stringResource(R.string.imported)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) d.run {
            csv = withContext(Dispatchers.IO) { uris.map { u -> context.contentResolver.openInputStream(u)?.use { it.readBytes().decodeToString() }.orEmpty() } }
            found = shell.tasker.api.importCodecks(csv.first(), true); refs = null; null
        }
    }
    Block(null) {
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
