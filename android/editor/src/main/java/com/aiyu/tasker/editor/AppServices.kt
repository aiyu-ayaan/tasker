package com.aiyu.tasker.editor

import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Draw
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.Place
import com.aiyu.tasker.engine.text.*
import kotlinx.serialization.json.JsonPrimitive
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.taskColors

/** The editor's view of the app. [ownerId]: whose drawings the text shows, a task or milestone. [pageId]: the page the text is of. */
@Composable
fun rememberEditorServices(projectId: String, ownerId: String? = null, pageId: String? = null, nested: Boolean = false, onOpen: (url: String) -> Unit = {}): EditorServices {
    val opened by rememberUpdatedState(onOpen)
    val shell = LocalShell.current
    val context = LocalContext.current
    var picked by remember { mutableStateOf<((String, String) -> Unit)?>(null) }
    val pick = rememberImagePicker(projectId) { picked?.invoke("/api/bilder/${it.id}", it.name.substringBeforeLast('.')) }
    var transfer by remember { mutableStateOf<Float?>(null) }
    var file by remember { mutableStateOf<((String, String) -> Unit)?>(null) }
    val pickFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val done = file
        if (uri != null && done != null) shell.scope.attempt(shell) {
            transfer = 0f
            try { shell.tasker.upload(context.applicationContext, uri, projectId) { transfer = it }.let { done(it.url, linkText(it.name).ifEmpty { "file" }) } } finally { transfer = null }
        }
    }
    val fileMenu = rememberFileMenu { transfer = it }
    val newColumns = newCatalogColumns()
    val catalogName = stringResource(R.string.catalog)
    val choosePage = stringResource(R.string.choose_page); val search = stringResource(R.string.search)
    LaunchedEffect(projectId) { shell.tasker.loadPeople(projectId) }
    val people = shell.tasker.state.collectAsState().value.people[projectId].orEmpty()
    // Anew with other titles, so that the references and links in the text show them.
    val boot = shell.tasker.state.collectAsState().value.boot
    val untitled = stringResource(R.string.untitled)
    return remember(projectId, ownerId, pageId, nested, shell, people, boot?.notes, boot?.tasks, boot?.milestones, boot?.terms, boot?.ai) {
        object : EditorServices {
            private val state get() = shell.tasker.state.value
            // A synced page shows none on the web either.
            override val terms = if (nested) emptyList() else boot?.terms.orEmpty().filter { it.projectId == projectId && it.term.isNotBlank() }
            override val canUpload get() = state.file == null && state.mayEdit(projectId)
            override val canCreateTask get() = state.mayEdit(projectId)
            private fun info(x: Item) = RefInfo(x.ref, x.title, x.isDone(), x.id)
            override fun refTitle(ref: Int): RefInfo? = state.ws?.let { ws -> ws.tasks.find { it.ref == ref } ?: ws.milestones.find { it.ref == ref } }?.let(::info)
                ?: state.boot?.refStubs?.find { it.ref == ref }?.let { RefInfo(ref, it.title, false, it.id) }
            override fun openRef(ref: Int) { refTitle(ref)?.let { shell.tasker.reveal(it.id) } }
            override fun searchRefs(query: String): List<RefInfo> {
                val ws = state.ws ?: return emptyList()
                // Without a number it cannot be referred to yet.
                if (query.isBlank()) return ws.tasks.filter { it.ref != 0 && it.projectId == projectId && ws.isActive(it) }.sortedByDescending { it.ref }.take(20).map(::info)
                return searchWorkspace(ws, parseQuery(query), projectId, true).filter { it.item.ref != 0 }.take(20).map { info(it.item) }
            }
            private fun info(n: Note) = PageInfo(n.id, n.title.ifBlank { untitled }, n.icon, if (n.projectId == projectId) "" else state.boot?.projects?.find { it.id == n.projectId }?.name.orEmpty())
            override fun page(id: String) = state.pages.find { it.id == id }?.let(::info)
            override fun searchPages(query: String) = searchPages(state.pages, query, projectId, pageId).map(::info)
            override val canCreatePage get() = pageId != null && state.file == null && state.mayEdit(projectId)
            override fun createPage(title: String, onPage: (String) -> Unit) {
                shell.scope.attempt(shell) { onPage(shell.tasker.addNote(projectId, pageId, title, open = false)) }
            }
            override fun createTask(title: String, onRef: (Int) -> Unit) {
                shell.scope.attempt(shell) {
                    val id = shell.tasker.addTask(title, Place(projectId = projectId))
                    // The number is the server's to give: without a connection this waits.
                    shell.tasker.numbered(id)?.let { onRef(it.ref) }
                }
            }
            override fun pickImage(onPicked: (String, String) -> Unit) { picked = onPicked; pick() }
            override fun drawings() = state.boot?.drawings.orEmpty().filter { ownerId != null && (it.taskId == ownerId || it.milestoneId == ownerId) }.map { it.name }
            override fun catalogs() = state.boot?.catalogs.orEmpty().filter { it.projectId == projectId }.map { it.name }
            override fun pickPage(onPage: (PageInfo) -> Unit) = shell.menu(choosePage) {
                listOf(MenuItem.Filter(search)) + searchPages(state.pages, "", projectId, pageId, Int.MAX_VALUE).map(::info).map { p ->
                    MenuItem.Entry("${p.icon.ifEmpty { "📄" }} ${p.title}" + if (p.where.isEmpty()) "" else " · ${p.where}") { onPage(p) }
                }
            }
            override fun pickFile(onFile: (String, String) -> Unit) { file = onFile; pickFile.launch(arrayOf("*/*")) }
            override val transfer get() = transfer
            override val canCreateDrawing get() = ownerId != null && state.file == null && state.mayEdit(projectId)
            override fun createDrawing(onName: (String) -> Unit) { shell.scope.attempt(shell) { onName(shell.tasker.addDrawing(ownerId!!)) } }
            override fun createCatalog(onName: (String) -> Unit) {
                val taken = catalogs().map { it.lowercase() }
                val name = generateSequence(1) { it + 1 }.map { if (it == 1) catalogName else "$catalogName $it" }.first { it.lowercase() !in taken }
                shell.scope.attempt(shell) { shell.tasker.createCatalog(projectId, name, newColumns); onName(name) }
            }
            override fun person(id: String) = people.find { it.id == id }
            override fun searchPeople(query: String) = people.filter { it.name.contains(query.trim(), ignoreCase = true) }
            override val nested get() = nested
            override suspend fun preview(url: String) = shell.tasker.preview(projectId, url)
            override val textId = pageId ?: ownerId
            override val canAskAi get() = textId != null && shell.tasker.canAskAi(projectId)
            override val aiTitle get() = ownerId?.let { state.ws?.item(it) }?.title
            override fun useTitle(title: String) {
                val id = ownerId ?: return
                shell.tasker.patch(if (state.ws?.task(id) != null) "task" else "milestone", id, mapOf("title" to JsonPrimitive(title)))
            }
            override val aiLeft get() = boot?.ai?.left
            override suspend fun askAi(action: String, text: String, more: String, onText: (String) -> Unit) = shell.tasker.askAi(textId!!, action, text, more, onText)
            override fun canShow(id: String) = id != pageId && state.boot?.notes?.any { it.id == id } == true
            override fun openUrl(url: String) {
                if (isOwnAddress(url)) return
                opened(url)
                fileOf(url)?.let { return fileMenu(it, it.id + "." + it.ext) }
                pageIdOf(url)?.let { id -> if (state.boot?.notes?.any { it.id == id } == true) return shell.tasker.reveal(id) }
                if (shell.tasker.openLink(if (url.startsWith("/s/")) shell.tasker.absolute(url) else url)) return
                val uri = shell.tasker.absolute(url).toUri()
                if (uri.scheme !in setOf("http", "https", "mailto", "tel")) return
                try { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: android.content.ActivityNotFoundException) { }
            }

            @Composable override fun Picture(src: String, alt: String, modifier: Modifier) {
                val url = shell.tasker.absolute(src)
                Whole(url, alt.ifEmpty { null }, modifier.sharedPicture("pic-$url").clickable { shell.open(Layer.Viewer(listOf(Picture(url, alt, "pic-$url")), 0)) })
            }

            @Composable override fun Drawing(name: String, modifier: Modifier) {
                if (ownerId == null) return Small(name)
                val drawings = shell.tasker.state.collectAsState().value.boot?.drawings
                val dark = MaterialTheme.taskColors.dark
                // Its address carries the version, so a drawing changed elsewhere is loaded again.
                val url = remember(drawings, name, dark) { shell.tasker.drawingUrl(ownerId, name, dark) }
                Column(modifier, Arrangement.spacedBy(4.dp)) {
                    Whole(url, name, Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).sharedPicture("pic-$url").clickable { shell.open(Layer.Viewer(listOf(Picture(url, name, "pic-$url")), 0)) })
                    if (canCreateDrawing) TextButton({ shell.open(Layer.DrawingEditor(ownerId, name)) }) { Icon(Icons.Rounded.Draw, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.drawing_edit, name)) }
                    else Small(name)
                }
            }

            @Composable override fun CatalogView(name: String, editable: Boolean) {
                val now by shell.tasker.state.collectAsState()
                val c = now.boot?.catalogs?.find { it.projectId == projectId && it.name.equals(name, ignoreCase = true) } ?: return Small(name)
                if (editable && now.mayEdit(projectId)) Column(Modifier.fillMaxWidth()) { CatalogBox(c, true) } else CatalogTable(c)
            }

            @Composable override fun PageText(id: String) {
                val note = shell.tasker.state.collectAsState().value.boot?.notes?.find { it.id == id } ?: return
                MarkdownField(note.desc, {}, rememberEditorServices(note.projectId, pageId = id, nested = true), true, "", Modifier.fillMaxWidth())
            }

            @Composable override fun FileView(file: FileLink, name: String) = FileCard(file, name) { fileMenu(file, name) }
        }
    }
}

/** A picture as wide as the text, and as high as that makes it: left to itself it keeps its own height and is cut. */
@Composable
private fun Whole(url: String, description: String?, modifier: Modifier) {
    var ratio by remember(url) { mutableStateOf<Float?>(null) }
    AsyncImage(
        url, description, modifier.then(ratio?.let { Modifier.aspectRatio(it) } ?: Modifier),
        onSuccess = { val size = it.painter.intrinsicSize; if (size.width > 0 && size.height > 0) ratio = size.width / size.height },
        contentScale = ContentScale.FillWidth,
    )
}
