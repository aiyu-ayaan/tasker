package com.aiyu.tasker.ui.parts

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.graphics.scale
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import com.aiyu.tasker.engine.model.ImageEntry
import com.aiyu.tasker.engine.model.Settings
import com.aiyu.tasker.engine.model.Task
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.Shell
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private class Ready(val name: String, val bytes: ByteArray, val thumb: ByteArray, val width: Int, val height: Int)

/** [scale] says by how much to make it smaller, from its width and height. */
private fun decode(context: Context, uri: Uri, scale: (Int, Int) -> Float): Bitmap =
    if (Build.VERSION.SDK_INT >= 28) ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { d, info, _ ->
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val f = scale(info.size.width, info.size.height)
        if (f < 1) d.setTargetSize((info.size.width * f).roundToInt().coerceAtLeast(1), (info.size.height * f).roundToInt().coerceAtLeast(1))
    } else {
        // shortcut: before Android 9 the turn stored in a photo is not applied, read EXIF if that matters.
        @Suppress("DEPRECATION") android.provider.MediaStore.Images.Media.getBitmap(context.contentResolver, uri)
    }

private fun webp(b: Bitmap, quality: Int): ByteArray = ByteArrayOutputStream().also {
    @Suppress("DEPRECATION") b.compress(if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP, quality, it)
}.toByteArray()

private const val FACE = 256

/** The middle of a picture as a small square, for a profile. */
suspend fun avatarOf(context: Context, uri: Uri): ByteArray = withContext(Dispatchers.Default) {
    val b = try { decode(context, uri) { w, h -> FACE.toFloat() / minOf(w, h) } } catch (e: java.io.IOException) { throw ApiException(context.getString(R.string.image_unreadable), 415) }
    val edge = minOf(b.width, b.height)
    val square = Bitmap.createBitmap(b, (b.width - edge) / 2, (b.height - edge) / 2, edge, edge)
    webp(if (edge > FACE) square.scale(FACE, FACE) else square, 85)
}

/** Pictures are made small here, as in `src/client/ui/imageFile.ts`; the server only stores them. */
private fun prepare(context: Context, uri: Uri, settings: Settings): Ready {
    val mime = context.contentResolver.getType(uri).orEmpty()
    if (mime == "image/gif" || mime == "image/svg+xml") throw ApiException(context.getString(R.string.image_kind), 415)
    val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "image"
    val whole = decode(context, uri) { w, h -> settings.imageMaxEdge.toFloat() / maxOf(w, h) }
    fun fit(b: Bitmap, edge: Int): Bitmap { val f = edge.toFloat() / maxOf(b.width, b.height); return if (f >= 1) b else b.scale((b.width * f).roundToInt().coerceAtLeast(1), (b.height * f).roundToInt().coerceAtLeast(1)) }
    var picture = fit(whole, settings.imageMaxEdge)
    val limit = settings.imageMaxKb * 1024
    var out = webp(picture, 92)
    repeat(4) { round ->
        for (q in listOf(92, 84, 75, 67, 58, 50)) { if (out.size <= limit) return@repeat; out = webp(picture, q) }
        if (out.size > limit && round < 3) { picture = fit(picture, (maxOf(picture.width, picture.height) * .75f).roundToInt()); out = webp(picture, 92) }
    }
    return Ready(name.substringBeforeLast('.') + ".webp", out, webp(fit(whole, 400), 70), picture.width, picture.height)
}

suspend fun uploadImage(context: Context, shell: Shell, uri: Uri, projectId: String?, folderId: String? = null): ImageEntry {
    val r = withContext(Dispatchers.Default) {
        try { prepare(context, uri, shell.tasker.state.value.settings) } catch (e: java.io.IOException) { throw ApiException(context.getString(R.string.image_unreadable), 415) }
    }
    return shell.tasker.addImage(r.name, r.bytes, r.thumb, "image/webp", r.width, r.height, projectId, folderId)
}

/** The picture behind [address], also an SVG, as a picture of the project's gallery. */
suspend fun uploadPicture(context: Context, shell: Shell, address: String, projectId: String): ImageEntry {
    val bytes = shell.tasker.api.picture(address)
    val drawn = SingletonImageLoader.get(context).execute(ImageRequest.Builder(context).data(bytes).size(512).allowHardware(false).build())
    val bitmap = (drawn as? SuccessResult)?.image?.toBitmap() ?: throw ApiException(context.getString(R.string.image_unreadable), 415)
    val file = withContext(Dispatchers.IO) {
        File.createTempFile("icon", ".png", context.cacheDir).also { f -> f.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) } }
    }
    return try { uploadImage(context, shell, Uri.fromFile(file), projectId) } finally { file.delete() }
}

/** Lets one choose pictures from the phone and uploads them; [onDone] gets each. */
@Composable
fun rememberImagePicker(projectId: String?, folderId: String? = null, onDone: (ImageEntry) -> Unit = {}): () -> Unit {
    val shell = LocalShell.current
    val context = LocalContext.current.applicationContext
    val into by rememberUpdatedState(projectId to folderId)
    val done by rememberUpdatedState(onDone)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        shell.scope.attempt(shell) { for (u in uris) done(uploadImage(context, shell, u, into.first, into.second)) }
    }
    return { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
}

/**
 * The menu entries that set and remove the background image of a section. Call it outside the menu: the picker must
 * still be there when the menu is gone.
 */
@Composable
fun rememberBackgroundEntries(projectId: String): (Task) -> List<MenuItem> {
    val t = LocalShell.current.tasker
    var into by rememberSaveable { mutableStateOf("") }
    val pick = rememberImagePicker(projectId) { t.patch("task", into, mapOf("coverImageId" to js(it.id))) }
    val choose = stringResource(R.string.bg_choose)
    val replace = stringResource(R.string.bg_replace)
    val remove = stringResource(R.string.bg_remove)
    return { s ->
        listOfNotNull(
            MenuItem.Entry(if (s.coverImageId == null) choose else replace) { into = s.id; pick() },
            s.coverImageId?.let { MenuItem.Entry(remove) { t.patch("task", s.id, mapOf("coverImageId" to js(null as String?))) } },
        )
    }
}

/**
 * A picture faintly behind a section, as the desktop shows it: as wide as the section, from its top, fading out
 * downwards. Faint enough that the text reads in light and dark.
 */
@Composable
fun BehindSection(imageId: String?, content: @Composable () -> Unit) {
    if (imageId == null) return content()
    var ratio by remember(imageId) { mutableStateOf<Float?>(null) }
    Box {
        AsyncImage(
            LocalShell.current.tasker.imageUrl(imageId), null,
            Modifier.matchParentSize().graphicsLayer { alpha = .08f; compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
                drawContent()
                val end = minOf(size.height, ratio?.let { size.width * it } ?: size.height)
                drawRect(Brush.verticalGradient(.55f to Color.Black, 1f to Color.Transparent, endY = end), blendMode = BlendMode.DstIn)
            },
            onSuccess = { val s = it.painter.intrinsicSize; if (s.width > 0) ratio = s.height / s.width },
            alignment = Alignment.TopCenter, contentScale = ContentScale.FillWidth,
        )
        content()
    }
}
