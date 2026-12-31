package com.aiyu.tasker.library

import com.aiyu.tasker.ui.parts.backShrink
import com.aiyu.tasker.ui.parts.wheel
import kotlin.math.pow
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.ui.theme.hexColor
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*

/** The pictures of a project in their folders. Holding one starts a selection. */
@Composable
fun Images(state: TaskerState, padding: PaddingValues, folder: String?, onFolder: (String?) -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val ids = state.projectIds
    var picked by rememberSaveable(state.scope) { mutableStateOf(emptySet<String>()) }
    var allFolders by rememberSaveable(folder) { mutableStateOf(false) }
    var allImages by rememberSaveable(folder) { mutableStateOf(false) }
    val project = if (state.scope != TaskerState.ALL) state.scope else state.lastProject ?: ids.firstOrNull()
    val may = state.mayEdit(project)
    val add = rememberImagePicker(project, folder)
    val folders = state.folders.filter { (it.projectId in ids || it.projectId == null) && it.parentId == folder }.sortedBy { it.name.lowercase() }
    val images = state.images?.filter { (it.projectId in ids || it.projectId == null) && it.deletedAt == null && it.folderId == folder }
    val path = generateSequence(folder) { f -> state.folders.find { it.id == f }?.parentId }.mapNotNull { f -> state.folders.find { it.id == f } }.toList().asReversed()
    val newFolder = stringResource(R.string.new_folder)
    val create = stringResource(R.string.create)
    val up = Modifier.backShrink(folder != null || picked.isNotEmpty()) { if (picked.isNotEmpty()) picked = emptySet() else onFolder(path.lastOrNull()?.parentId) }
    LazyVerticalGrid(
        GridCells.Adaptive(if (isCompact()) 112.dp else 160.dp), up.fillMaxSize(),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + barRoom()),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        item("bar", { GridItemSpan(maxLineSpan) }) {
            if (picked.isNotEmpty()) PickedBar(state, picked, folder) { picked = emptySet() }
            else Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                TextButton({ onFolder(null) }, enabled = folder != null) { Text(stringResource(R.string.all_images)) }
                for (f in path) { Small("/"); TextButton({ onFolder(f.id) }, enabled = f.id != folder) { Text(f.name) } }
                if (may) {
                    FilledTonalButton({ add() }) { Icon(Icons.Rounded.AddPhotoAlternate, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.add_images)) }
                    TextButton({ shell.prompt = Prompt(newFolder, action = create) { t.addFolder(it, project, folder) } }) { Text(newFolder) }
                }
            }
        }
        if (folders.isNotEmpty()) item("h-folders", { GridItemSpan(maxLineSpan) }) { Part(stringResource(R.string.folders), folders.size, FOLDERS_SHOWN, allFolders) { allFolders = !allFolders } }
        // A phone has three columns: two of them would leave a hole beside each folder.
        items(if (allFolders) folders else folders.take(FOLDERS_SHOWN), { it.id }, { GridItemSpan(if (maxLineSpan < 4) maxLineSpan else 2) }) { f ->
            Surface(Modifier.animateItem(placementSpec = moves()).clip(MaterialTheme.shapes.large).rightClick({ if (may) shell.menu(f.name) { folderMenu(shell, f) } }).combinedClickable(onLongClick = { if (may) shell.menu(f.name) { folderMenu(shell, f) } }) { onFolder(f.id) }, color = MaterialTheme.colorScheme.secondaryContainer) {
                Row(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Icon(Icons.Rounded.Folder, null)
                    Column(Modifier.weight(1f)) {
                        Text(f.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        // With several projects in view, a folder says whose it is.
                        if (ids.size > 1) state.ws?.project(f.projectId)?.let { Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { ProjectMark(it, 8.dp); Small(it.name, color = MaterialTheme.colorScheme.onSecondaryContainer) } }
                    }
                    Small(state.images.orEmpty().count { it.folderId == f.id && it.deletedAt == null }.toString(), color = MaterialTheme.colorScheme.onSecondaryContainer)
                }
            }
        }
        if (images == null) item("load", { GridItemSpan(maxLineSpan) }) { Box(Modifier.fillMaxWidth().padding(48.dp), Alignment.Center) { ContainedLoadingIndicator() } }
        else if (images.isEmpty() && folders.isEmpty()) item("none", { GridItemSpan(maxLineSpan) }) { EmptyState(Icons.Rounded.Image, stringResource(R.string.no_images), stringResource(R.string.no_images_hint)) }
        else if (images.isNotEmpty()) item("h-images", { GridItemSpan(maxLineSpan) }) { Part(stringResource(R.string.view_images), images.size, IMAGES_SHOWN, allImages) { allImages = !allImages } }
        itemsIndexed(images.orEmpty().let { if (allImages) it else it.take(IMAGES_SHOWN) }, { _, it -> it.id }) { i, img ->
            val url = t.imageUrl(img.id)
            val on = img.id in picked
            Box(Modifier.animateItem(placementSpec = moves()).aspectRatio(1f)) {
                AsyncImage(
                    t.imageUrl(img.id, small = true), img.name,
                    Modifier.fillMaxSize().padding(if (on) 8.dp else 0.dp).sharedPicture("pic-$url").clip(MaterialTheme.shapes.medium).background(MaterialTheme.colorScheme.surfaceContainer)
                        .rightClick({ if (may) picked = picked + img.id }).combinedClickable(onLongClick = { if (may) picked = picked + img.id }) {
                            if (picked.isEmpty()) shell.open(Layer.Viewer(images.orEmpty().map { x -> t.imageUrl(x.id).let { Picture(it, x.name, "pic-$it", x.id) } }, i)) else picked = if (on) picked - img.id else picked + img.id
                        }, contentScale = ContentScale.Crop,
                )
                if (on) Icon(Icons.Rounded.CheckCircle, stringResource(R.string.selected), Modifier.align(Alignment.TopEnd).padding(4.dp).background(MaterialTheme.colorScheme.surface, androidx.compose.foundation.shape.CircleShape), MaterialTheme.colorScheme.primary)
            }
        }
    }
}

private const val FOLDERS_SHOWN = 4
private const val IMAGES_SHOWN = 12

/** The heading of the folders or the pictures; with more than fit, it unfolds the rest. */
@Composable
private fun Part(title: String, count: Int, shown: Int, all: Boolean, toggle: () -> Unit) =
    SectionTitle(title, Modifier.padding(start = 4.dp), count.toString()) {
        if (count > shown) TextButton(toggle) { Text(stringResource(if (all) R.string.show_less else R.string.view_all)) }
    }

@Composable
private fun folderMenu(shell: Shell, f: ImageFolder): List<MenuItem> {
    val rename = stringResource(R.string.rename); val save = stringResource(R.string.save)
    val all = stringResource(R.string.delete_folder_all); val text = stringResource(R.string.delete_folder_text, f.name)
    return listOf(
        MenuItem.Entry(rename) { shell.prompt = Prompt(rename, f.name, action = save) { shell.tasker.patchFolder(f.id, name = it) } },
        MenuItem.Entry(stringResource(R.string.to_top), enabled = f.parentId != null) { shell.tasker.patchFolder(f.id, toTop = true) },
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.delete_folder), danger = true) { shell.tasker.deleteFolder(f.id, false) },
        MenuItem.Entry(all, danger = true) { shell.confirm = Confirm(all, text, all) { shell.tasker.deleteFolder(f.id, true) } },
    )
}

@Composable
private fun PickedBar(state: TaskerState, picked: Set<String>, folder: String?, done: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val move = stringResource(R.string.move_to)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(pluralStringResource(R.plurals.selected_n, picked.size, picked.size), Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.titleMedium)
        IconButton({ shell.menu(move) {
            listOf(MenuItem.Entry(stringResource(R.string.all_images), check = folder == null) { t.sortIntoFolder(picked.toList(), null); done() }) +
                state.folders.filter { it.projectId in state.projectIds }.map { f -> MenuItem.Entry(f.name, check = folder == f.id) { t.sortIntoFolder(picked.toList(), f.id); done() } }
        } }) { Icon(Icons.Rounded.DriveFileMove, move) }
        IconButton({ t.trashImages(picked.toList()); done() }) { Icon(Icons.Rounded.Delete, stringResource(R.string.to_trash)) }
        IconButton(done) { Icon(Icons.Rounded.Close, stringResource(R.string.cancel)) }
    }
}

/** A picture in full: pinch and double tap to zoom, swipe to the next. */
@Composable
fun Viewer(state: TaskerState, layer: Layer.Viewer, onBack: () -> Unit) {
    val pager = rememberPagerState(layer.index) { layer.images.size }
    var zoomed by remember { mutableStateOf(false) }
    val pic = layer.images[pager.currentPage]
    val entry = state.images?.find { it.id == pic.id }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        HorizontalPager(pager, userScrollEnabled = !zoomed) { i -> Zoomable(layer.images[i], i == pager.currentPage) { zoomed = it } }
        Row(Modifier.background(Color.Black.copy(alpha = .45f)).fillMaxWidth().statusBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.Rounded.Close, stringResource(R.string.close), tint = Color.White) }
            Column(Modifier.weight(1f)) {
                Text(pic.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val uses = entry?.usage?.live.orEmpty()
                if (entry != null) Small("${entry.width} × ${entry.height}" + if (uses.isEmpty()) "" else ", " + uses.joinToString { use -> state.pages.find { it.id == use.id }?.title?.ifBlank { null } ?: use.title }, color = Color.White.copy(alpha = .8f))
            }
            if (layer.images.size > 1) Small("${pager.currentPage + 1}/${layer.images.size}", Modifier.padding(horizontal = 12.dp), Color.White)
        }
    }
}

@Composable
private fun Zoomable(pic: Picture, current: Boolean, onZoom: (Boolean) -> Unit) {
    var zoom by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    LaunchedEffect(current) { if (!current) { zoom = 1f; pan = Offset.Zero } }
    LaunchedEffect(zoom > 1f, current) { if (current) onZoom(zoom > 1f) }
    AsyncImage(
        pic.url, pic.title,
        Modifier.fillMaxSize().then(if (current) Modifier.sharedThing(pic.key) else Modifier)
            .pointerInput(Unit) { detectTapGestures(onDoubleTap = { zoom = if (zoom > 1f) 1f else 2.5f; pan = Offset.Zero }) }
            .wheel { _, by, _ ->
                zoom = (zoom * 1.2f.pow(-by.y)).coerceIn(1f, 6f)
                val max = Offset(size.width * (zoom - 1) / 2, size.height * (zoom - 1) / 2)
                pan = Offset(pan.x.coerceIn(-max.x, max.x), pan.y.coerceIn(-max.y, max.y))
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val e = awaitPointerEvent()
                        // One finger on an unzoomed picture belongs to the pager.
                        if (e.changes.size > 1 || zoom > 1f) {
                            zoom = (zoom * e.calculateZoom()).coerceIn(1f, 6f)
                            val max = Offset(size.width * (zoom - 1) / 2, size.height * (zoom - 1) / 2)
                            pan = (pan + e.calculatePan()).let { Offset(it.x.coerceIn(-max.x, max.x), it.y.coerceIn(-max.y, max.y)) }
                            e.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (e.changes.any { it.pressed })
                }
            }.graphicsLayer { scaleX = zoom; scaleY = zoom; translationX = pan.x; translationY = pan.y },
        contentScale = ContentScale.Fit,
    )
}
