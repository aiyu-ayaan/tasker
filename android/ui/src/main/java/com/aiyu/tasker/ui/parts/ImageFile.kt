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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.graphics.scale
import com.aiyu.tasker.engine.model.ImageEntry
import com.aiyu.tasker.engine.model.Settings
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.Shell
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

private class Ready(val name: String, val bytes: ByteArray, val thumb: ByteArray, val width: Int, val height: Int)

/** Pictures are made small here, as in `src/client/ui/imageFile.ts`; the server only stores them. */
private fun prepare(context: Context, uri: Uri, settings: Settings): Ready {
    val mime = context.contentResolver.getType(uri).orEmpty()
    if (mime == "image/gif" || mime == "image/svg+xml") throw ApiException(context.getString(R.string.image_kind), 415)
    val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "image"
    val whole = if (Build.VERSION.SDK_INT >= 28) ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { d, info, _ ->
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val big = maxOf(info.size.width, info.size.height)
        if (big > settings.imageMaxEdge) { val f = settings.imageMaxEdge.toFloat() / big; d.setTargetSize((info.size.width * f).roundToInt().coerceAtLeast(1), (info.size.height * f).roundToInt().coerceAtLeast(1)) }
    } else {
        // shortcut: before Android 9 the turn stored in a photo is not applied, read EXIF if that matters.
        @Suppress("DEPRECATION") android.provider.MediaStore.Images.Media.getBitmap(context.contentResolver, uri)
    }
    fun webp(b: Bitmap, quality: Int): ByteArray = ByteArrayOutputStream().also {
        @Suppress("DEPRECATION") b.compress(if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP, quality, it)
    }.toByteArray()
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
