package com.aiyu.tasker.editor

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.Place
import com.aiyu.tasker.engine.text.pageIdOf
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.taskColors
import kotlinx.serialization.json.contentOrNull

/** The editor's view of the app. [ownerId]: whose drawings the text shows, a task or milestone. [pageId]: the page the text is of. */
@Composable
fun rememberEditorServices(projectId: String, ownerId: String? = null, pageId: String? = null): EditorServices {
    val shell = LocalShell.current
    val context = LocalContext.current
    var picked by remember { mutableStateOf<((String, String) -> Unit)?>(null) }
    val pick = rememberImagePicker(projectId) { picked?.invoke("/api/bilder/${it.id}", it.name.substringBeforeLast('.')) }
    // Anew with other titles, so that the references and links in the text show them.
    val boot = shell.tasker.state.collectAsState().value.boot
    val untitled = stringResource(R.string.untitled)
    return remember(projectId, ownerId, pageId, shell, boot?.notes, boot?.tasks, boot?.milestones) {
        object : EditorServices {
            private val state get() = shell.tasker.state.value
            override val canCreateTask get() = state.mayEdit(projectId)
            private fun info(x: Item) = RefInfo(x.ref, x.title, x.isDone(), x.id)
            override fun refTitle(ref: Int): RefInfo? = state.ws?.let { ws -> ws.tasks.find { it.ref == ref } ?: ws.milestones.find { it.ref == ref } }?.let(::info)
                ?: state.boot?.refStubs?.find { it.ref == ref }?.let { RefInfo(ref, it.title, false, it.id) }
            override fun openRef(ref: Int) { refTitle(ref)?.let { shell.tasker.reveal(it.id) } }
            override fun searchRefs(query: String): List<RefInfo> {
                val ws = state.ws ?: return emptyList()
                if (query.isBlank()) return ws.tasks.filter { it.projectId == projectId && ws.isActive(it) }.sortedByDescending { it.ref }.take(20).map(::info)
                return searchWorkspace(ws, parseQuery(query), projectId, true).take(20).map { info(it.item) }
            }
            private fun info(n: Note) = PageInfo(n.id, n.title.ifBlank { untitled }, n.icon, if (n.projectId == projectId) "" else state.boot?.projects?.find { it.id == n.projectId }?.name.orEmpty())
            override fun page(id: String) = state.boot?.notes?.find { it.id == id }?.let(::info)
            override fun searchPages(query: String) = searchPages(state.boot?.notes.orEmpty(), query, projectId, pageId).map(::info)
            override val canCreatePage get() = pageId != null && state.file == null && state.mayEdit(projectId)
            override fun createPage(title: String, onPage: (String) -> Unit) {
                shell.scope.attempt(shell) { onPage(shell.tasker.addNote(projectId, pageId, title, open = false)) }
            }
            override fun createTask(title: String, onRef: (Int) -> Unit) {
                shell.scope.attempt(shell) {
                    val id = shell.tasker.addTask(title, Place(projectId = projectId))
                    state.ws?.task(id)?.let { onRef(it.ref) }
                }
            }
            override fun pickImage(onPicked: (String, String) -> Unit) { picked = onPicked; pick() }
            override fun drawings() = state.boot?.drawings.orEmpty().filter { ownerId != null && (it.taskId == ownerId || it.milestoneId == ownerId) }.map { it.name }
            override fun catalogs() = state.boot?.catalogs.orEmpty().filter { it.projectId == projectId }.map { it.name }
            override fun openUrl(url: String) {
                pageIdOf(url)?.let { id -> if (state.boot?.notes?.any { it.id == id } == true) return shell.tasker.reveal(id) }
                if (shell.tasker.openLink(if (url.startsWith("/s/")) shell.tasker.absolute(url) else url)) return
                val uri = shell.tasker.absolute(url).toUri()
                if (uri.scheme !in setOf("http", "https", "mailto", "tel")) return
                try { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: android.content.ActivityNotFoundException) { }
            }

            @Composable override fun Picture(src: String, alt: String, modifier: Modifier) {
                val url = shell.tasker.absolute(src)
                AsyncImage(url, alt.ifEmpty { null }, modifier.sharedThing("pic-$url").clickable { shell.open(Layer.Viewer(listOf(Picture(url, alt, "pic-$url")), 0)) }, contentScale = ContentScale.FillWidth)
            }

            @Composable override fun Drawing(name: String, modifier: Modifier) {
                if (ownerId == null) return Small(name)
                val url = shell.tasker.drawingUrl(ownerId, name, MaterialTheme.taskColors.dark)
                Column(modifier, Arrangement.spacedBy(4.dp)) {
                    AsyncImage(url, name, Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).sharedThing("pic-$url").clickable { shell.open(Layer.Viewer(listOf(Picture(url, name, "pic-$url")), 0)) }, contentScale = ContentScale.FillWidth)
                    Small(stringResource(R.string.drawing_view_only, name))
                }
            }

            @Composable override fun CatalogView(name: String) {
                val now by shell.tasker.state.collectAsState()
                val c = now.boot?.catalogs?.find { it.projectId == projectId && it.name.equals(name, ignoreCase = true) } ?: return Small(name)
                CatalogTable(c)
            }
        }
    }
}

/** A catalog as a table; the design book is where it is changed. */
@Composable
fun CatalogTable(c: Catalog, modifier: Modifier = Modifier, onCell: ((CatalogRow, CatalogColumn) -> Unit)? = null, onRow: ((CatalogRow) -> Unit)? = null) {
    val shell = LocalShell.current
    val ws = shell.tasker.state.collectAsState().value.ws
    Surface(modifier, MaterialTheme.shapes.medium, MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.horizontalScroll(rememberScrollState())) {
            Row(Modifier.padding(horizontal = 8.dp)) {
                for (col in c.columns) Text(col.name, Modifier.width(140.dp).padding(8.dp), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
            }
            for (row in c.rows) {
                HorizontalDivider(Modifier.width(140.dp * c.columns.size + 16.dp))
                Row(Modifier.padding(horizontal = 8.dp).heightIn(min = 48.dp)) {
                    for (col in c.columns) {
                        val v = row.cells[col.id]?.contentOrNull.orEmpty()
                        Box(Modifier.width(140.dp).heightIn(min = 48.dp).then(if (onCell != null) Modifier.clickable { onCell(row, col) } else Modifier).padding(8.dp)) {
                            when {
                                v.isEmpty() -> {}
                                col.type == "image" -> AsyncImage(shell.tasker.imageUrl(v.substringAfterLast('/'), small = true), null, Modifier.size(56.dp).clip(MaterialTheme.shapes.small), contentScale = ContentScale.Crop)
                                col.type == "task" -> (ws?.task(v) ?: v.removePrefix("$").toIntOrNull()?.let { r -> ws?.tasks?.find { it.ref == r } }).let { t ->
                                    Text(t?.let { titleOf(it.title) } ?: v, if (t != null && onCell == null) Modifier.clickable { shell.tasker.select(t.id) } else Modifier, MaterialTheme.colorScheme.primary)
                                }
                                else -> Text(v, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                    if (onRow != null) TextButton({ onRow(row) }) { Text("⋯") }
                }
            }
        }
    }
}
