package com.aiyu.tasker.library

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.border
import com.aiyu.tasker.ui.theme.hexColor
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.logic.marksOf
import com.aiyu.tasker.engine.logic.notePath
import com.aiyu.tasker.engine.logic.withSubProjects
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.clickHaptics
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive

@Composable
fun Sheet(title: String, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) = FormSheet(onClose) {
    Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 32.dp), Arrangement.spacedBy(12.dp)) {
        Text(title, style = MaterialTheme.typography.headlineSmall); content()
    }
}

/** Who may open a project or a page. */
@Composable
fun ShareSheet(state: TaskerState, id: String, onClose: () -> Unit) {
    val shell = LocalShell.current
    val api = shell.tasker.api
    var info by remember { mutableStateOf<ShareInfo?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var email by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("view") }
    val scope = rememberCoroutineScope()
    val copy = rememberCopy()
    fun act(what: suspend () -> ShareInfo) { scope.launch { busy = true; error = null; try { info = what(); shell.tasker.reload() } catch (e: ApiException) { error = e.message } finally { busy = false } } }
    LaunchedEffect(id) { try { info = api.share(id) } catch (e: ApiException) { error = e.message } }
    val project = state.ws?.project(id)
    val name = project?.name ?: state.pages.find { it.id == id }?.title.orEmpty()
    Sheet(stringResource(R.string.share_title, titleOf(name)), onClose) {
        Text(stringResource(if (project != null) R.string.share_project else R.string.share_page), color = MaterialTheme.colorScheme.onSurfaceVariant)
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        val i = info ?: return@Sheet Loading()
        OutlinedTextField(email, { email = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.share_email)) }, singleLine = true, shape = MaterialTheme.shapes.medium, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
        AnimatedVisibility(email.isNotBlank()) {
            FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
                RolePick(role, true) { role = it }
                Button({ act { api.sharePerson(id, email.trim(), role).also { email = ""; shell.tasker.count("share_made", mapOf("level" to "person"), id) } } }, enabled = !busy) { Text(stringResource(R.string.add)) }
            }
        }
        for (p in i.people) Column {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(p.avatar.ifEmpty { p.name.take(1) })
                Column(Modifier.weight(1f)) { Text(p.name.ifEmpty { p.email }); Small(p.email) }
                IconButton({ act { api.unsharePerson(id, p.id) } }, enabled = !busy) { Icon(Icons.Rounded.Close, stringResource(R.string.remove_person, p.name)) }
            }
            // On a line of its own: beside the name there is no room for the longer languages.
            RolePick(p.role, !busy) { r -> act { api.sharePerson(id, p.email, r) } }
        }
        SectionTitle(stringResource(R.string.general_access))
        for ((level, title, hint) in listOf(Triple("restricted", R.string.lv_restricted, R.string.lv_restricted_hint), Triple("account", R.string.lv_account, R.string.lv_account_hint), Triple("everyone", R.string.lv_everyone, R.string.lv_everyone_hint)))
            Row(Modifier.fillMaxWidth().selectable(i.level == level, enabled = !busy, role = Role.RadioButton) { act { api.setShareLink(id, level, i.role).also { if (level != "restricted") shell.tasker.count("share_made", mapOf("level" to level), id) } } }, verticalAlignment = Alignment.CenterVertically) {
                RadioButton(i.level == level, null, Modifier.padding(12.dp), enabled = !busy)
                Column(Modifier.weight(1f)) { Text(stringResource(title)); Text(stringResource(hint), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
            }
        if (i.level != "restricted") FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) { Text(stringResource(R.string.link_may), Modifier.padding(end = 12.dp)); RolePick(i.role, !busy) { r -> act { api.setShareLink(id, i.level, r) } } }
        if (i.level == "everyone" && i.role == "edit") Text(stringResource(R.string.everyone_edit_warning), color = MaterialTheme.colorScheme.error)
        val below = remember(state.ws, id) { state.ws?.let { subTree(it.projects, id) }.orEmpty() }
        if (below.isNotEmpty()) {
            SectionTitle(stringResource(R.string.share_subs_title))
            val subs = i.subs.toSet()
            for ((p, depth) in below) {
                // What stands under an unticked one is closed with it.
                val open = notePath(state.ws?.projects.orEmpty(), p.id).map { it.id }.dropWhile { it != id }.drop(1).dropLast(1).all { it in subs }
                val on = open && p.id in subs
                val gone = withSubProjects(state.ws?.projects.orEmpty(), p.id).toSet()
                Row(
                    Modifier.fillMaxWidth().padding(start = (depth * 20).dp).toggleable(on, enabled = !busy && open, role = Role.Checkbox) { tick ->
                        act { api.setShareLink(id, i.level, i.role, if (tick) i.subs + p.id else i.subs - gone) }
                    },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Checkbox(on, null, Modifier.padding(vertical = 10.dp), enabled = !busy && open)
                    ProjectMark(p, 20.dp)
                    Column { Text(p.name); if (shell.tasker.isSealed(p.id)) Small(stringResource(R.string.share_sub_encrypted)) }
                }
            }
            Text(stringResource(R.string.share_subs_hint), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
        if (i.inherited.isNotEmpty()) Text(stringResource(R.string.also_through, i.inherited.joinToString { it.title }), color = MaterialTheme.colorScheme.onSurfaceVariant)
        FilledTonalButton({ copy(api.shareLink(id)) }, Modifier.fillMaxWidth()) { Icon(Icons.Rounded.Link, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.copy_link)) }
        if (i.level != "restricted" || i.people.isNotEmpty()) {
            val make = stringResource(R.string.make_private)
            val ask = stringResource(R.string.make_private_ask)
            TextButton({ shell.confirm = Confirm(make, ask, make) { act { api.unshare(id) } } }, Modifier.fillMaxWidth(), enabled = !busy, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text(make) }
        }
    }
}

/** The projects below this one, each with its depth, in the order of the drawer. */
private fun subTree(projects: List<Project>, id: String, depth: Int = 0): List<Pair<Project, Int>> =
    projects.filter { it.parentId == id }.sortedBy { it.order }.flatMap { listOf(it to depth) + subTree(projects, it.id, depth + 1) }

@Composable
private fun RolePick(role: String, enabled: Boolean, set: (String) -> Unit) = Row(horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
    ToggleButton(role == "view", { set("view") }, enabled = enabled, shapes = ButtonGroupDefaults.connectedLeadingButtonShapes()) { Text(stringResource(R.string.can_view)) }
    ToggleButton(role == "edit", { set("edit") }, enabled = enabled, shapes = ButtonGroupDefaults.connectedTrailingButtonShapes()) { Text(stringResource(R.string.can_edit)) }
}

/** The marks of a project and its cover pictures. */
@Composable
fun MarksSheet(state: TaskerState, projectId: String, onClose: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val ws = state.ws ?: return
    val p = ws.project(projectId) ?: return
    val may = state.mayEdit(projectId)
    var emoji by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    Sheet(stringResource(R.string.marks_cover), onClose) {
        IconPick(state, p, may && state.owns(projectId)) { t.patch("project", projectId, mapOf("iconImageId" to js(it))) }
        CoverPick(projectId, p.coverImageId, stringResource(R.string.project_cover), may && state.owns(projectId)) { t.patch("project", projectId, mapOf("coverImageId" to js(it))) }
        SectionTitle(stringResource(R.string.marks))
        for (m in marksOf(ws, projectId)) key(m.id) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(44.dp)) { TitleField(m.emoji, "⭐", may, "e${m.id}", style = MaterialTheme.typography.titleLarge, single = true) { t.patch("mark", m.id, mapOf("emoji" to JsonPrimitive(it.take(16)))) } }
                Box(Modifier.weight(1f)) { TitleField(m.name, stringResource(R.string.mark_name), may, m.id, style = MaterialTheme.typography.bodyLarge, single = true) { t.patch("mark", m.id, mapOf("name" to JsonPrimitive(it))) } }
                CoverPick(projectId, m.coverImageId, null, may) { t.patch("mark", m.id, mapOf("coverImageId" to js(it))) }
                if (may) IconButton({ t.trash("mark", m.id) }) { Icon(Icons.Rounded.Delete, stringResource(R.string.delete_mark, m.name)) }
            }
        }
        if (may) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(emoji, { emoji = it.take(16) }, Modifier.width(76.dp), placeholder = { Text("⭐") }, singleLine = true, shape = MaterialTheme.shapes.medium)
            OutlinedTextField(name, { name = it }, Modifier.weight(1f), placeholder = { Text(stringResource(R.string.new_mark)) }, singleLine = true, shape = MaterialTheme.shapes.medium)
            FilledIconButton({ shell.scope.attempt(shell) { t.create("mark", fields("projectId" to js(projectId), "emoji" to js(emoji.trim().ifEmpty { "⭐" }), "name" to js(name.trim()))); emoji = ""; name = "" } }, enabled = name.isNotBlank()) { Icon(Icons.Rounded.Add, stringResource(R.string.add)) }
        }
    }
}

/** The picture before the project's name: a new one, or one of its gallery. */
@Composable
private fun IconPick(state: TaskerState, p: Project, may: Boolean, set: (String?) -> Unit) {
    if (!may) return
    val t = LocalShell.current.tasker
    val pick = rememberImagePicker(p.id) { set(it.id) }
    LaunchedEffect(Unit) { t.needImages() }
    SectionTitle(stringResource(R.string.page_icon)) { ProjectMark(p, 24.dp) }
    val own = state.images.orEmpty().filter { it.projectId == p.id && it.deletedAt == null }
    if (own.isNotEmpty()) LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(own, { it.id }) { b ->
            val on = b.id == p.iconImageId
            AsyncImage(
                t.imageUrl(b.id, small = true), b.name,
                Modifier.size(56.dp).clip(MaterialTheme.shapes.small)
                    .then(if (on) Modifier.border(3.dp, MaterialTheme.colorScheme.primary, MaterialTheme.shapes.small) else Modifier)
                    .selectable(on, role = Role.RadioButton) { set(if (on) null else b.id) },
                contentScale = ContentScale.Crop,
            )
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilledTonalButton(pick) { Text(stringResource(R.string.upload_icon_image)) }
        if (p.iconImageId != null) TextButton({ set(null) }) { Text(stringResource(R.string.remove_icon_image)) }
    }
    IconSearch(p, set)
}

/** A new icon from elsewhere: words search for one, an address fetches the picture behind it. */
@Composable
private fun IconSearch(p: Project, set: (String?) -> Unit) {
    val shell = LocalShell.current
    val context = LocalContext.current.applicationContext
    var query by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<Pair<String, List<FoundIcon>>?>(null) }
    // `null`: icons with colours of their own.
    var tint by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    // Said here: the snackbar lies behind the sheet.
    var failed by remember { mutableStateOf<String?>(null) }
    // Icons of one colour are drawn in `currentColor`.
    fun painted(svg: String): ByteArray = (tint?.let { svg.replace("currentColor", it) } ?: svg).encodeToByteArray()
    fun run(what: suspend () -> Unit) {
        if (busy) return
        busy = true
        failed = null
        shell.scope.launch { try { what() } catch (e: ApiException) { failed = e.message } finally { busy = false } }
    }
    suspend fun take(bytes: ByteArray) = set(uploadPicture(context, shell, bytes, p.id).id)
    suspend fun look(words: String) { found = words to shell.tasker.api.icons(words, tint == null) }
    // Colourful and one colour are different icons: then it searches again.
    fun choose(to: String?) {
        val other = (to == null) != (tint == null)
        tint = to
        val words = found?.first
        if (other && words != null) run { look(words) }
    }
    val search = {
        val q = query.trim()
        if (q.isNotEmpty()) run {
            if (q.startsWith("http://", true) || q.startsWith("https://", true)) { take(shell.tasker.api.picture(q)); query = "" } else look(q.take(100))
        }
    }
    OutlinedTextField(
        query, { query = it.take(2000) }, Modifier.fillMaxWidth(), placeholder = { Text(stringResource(R.string.search_icons)) }, singleLine = true, shape = MaterialTheme.shapes.medium,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { search() }),
        trailingIcon = { if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else IconButton(search) { Icon(Icons.Rounded.Search, stringResource(R.string.search_icons)) } },
    )
    failed?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        FilterChip(tint == null, { choose(null) }, { Text(stringResource(R.string.colourful)) })
        val label = stringResource(R.string.icon_colour)
        for (color in ProjectColors.map { it.first } + listOf("#000000", "#FFFFFF")) {
            Box(
                Modifier.size(28.dp).clip(CircleShape).background(hexColor(color))
                    .border(if (tint == color) 3.dp else 1.dp, if (tint == color) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline, CircleShape)
                    .selectable(tint == color, role = Role.RadioButton) { choose(color) }
                    .semantics { contentDescription = "$label $color" },
            )
        }
    }
    val icons = found?.second ?: return
    if (icons.isEmpty()) Text(stringResource(R.string.no_icons_found), color = MaterialTheme.colorScheme.onSurfaceVariant)
    else LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(icons, { it.name }) { icon ->
            val bytes = remember(icon, tint) { painted(icon.svg) }
            AsyncImage(bytes, icon.name, Modifier.size(48.dp).clip(MaterialTheme.shapes.small).clickable(enabled = !busy) { run { take(bytes) } }.padding(6.dp))
        }
    }
}

@Composable
private fun CoverPick(projectId: String, id: String?, label: String?, may: Boolean, set: (String?) -> Unit) {
    val t = LocalShell.current.tasker
    val pick = rememberImagePicker(projectId) { set(it.id) }
    if (label == null) {
        IconButton({ if (id == null) pick() else set(null) }, enabled = may) { if (id == null) Icon(Icons.Rounded.AddPhotoAlternate, stringResource(R.string.choose_cover)) else AsyncImage(t.imageUrl(id, true), stringResource(R.string.remove_cover), Modifier.size(36.dp).clip(MaterialTheme.shapes.small), contentScale = ContentScale.Crop) }
        return
    }
    if (id != null) AsyncImage(t.imageUrl(id), label, Modifier.fillMaxWidth().aspectRatio(16f / 6).clip(MaterialTheme.shapes.large), contentScale = ContentScale.Crop)
    if (may) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilledTonalButton(pick) { Text(stringResource(if (id == null) R.string.choose_cover else R.string.replace_cover)) }
        if (id != null) TextButton({ set(null) }) { Text(stringResource(R.string.remove_cover)) }
    }
}
