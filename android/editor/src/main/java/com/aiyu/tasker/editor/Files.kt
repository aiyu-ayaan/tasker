package com.aiyu.tasker.editor

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.provider.OpenableColumns
import android.view.Gravity
import android.webkit.MimeTypeMap
import android.widget.FrameLayout
import android.widget.MediaController
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import androidx.core.content.getSystemService
import androidx.core.net.toUri
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.engine.text.FileKind
import com.aiyu.tasker.engine.text.FileLink
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.parts.MenuItem
import com.aiyu.tasker.ui.parts.Small
import com.aiyu.tasker.ui.parts.attempt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okio.BufferedSink
import java.io.File
import java.io.IOException

/* Uploaded files: choosing and sending one, playing it, and handing it to other apps. */

/** What the server takes. */
private const val FILE_MAX = 60L * 1024 * 1024

/** Sends what `uri` names, piece by piece: it may not fit into memory. */
private class UriBody(private val context: Context, private val uri: Uri, private val size: Long, private val sent: (Float) -> Unit) : RequestBody() {
    override fun contentType() = "application/octet-stream".toMediaType()
    override fun contentLength() = size
    override fun writeTo(sink: BufferedSink) {
        val from = context.contentResolver.openInputStream(uri) ?: throw IOException(context.getString(R.string.editor_cannot_read))
        from.use {
            val piece = ByteArray(64 * 1024)
            var done = 0L
            while (true) {
                val n = it.read(piece)
                if (n < 0) break
                sink.write(piece, 0, n)
                done += n
                sent(if (size > 0) done.toFloat() / size else -1f)
            }
        }
    }
}

internal suspend fun Tasker.upload(context: Context, uri: Uri, projectId: String, sent: (Float) -> Unit): com.aiyu.tasker.engine.model.FileEntry {
    val (name, size) = withContext(Dispatchers.IO) {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
            ?.use { if (it.moveToFirst()) it.getString(0) to (if (it.isNull(1)) -1 else it.getLong(1)) else null } ?: ("file" to -1L)
    }
    if (size > FILE_MAX) throw ApiException(context.getString(R.string.editor_file_large, FILE_MAX / 1024 / 1024), 413)
    return addFile(projectId, name, UriBody(context, uri, size, sent))
}

/** The file on this phone, in the cache of the app, under the name it has in the text but always with its real ending. */
internal suspend fun Tasker.local(context: Context, file: FileLink, name: String): File {
    val clean = name.replace(Regex("""[^\p{L}\p{N} ._()-]"""), "_").trim('.', ' ').take(80)
    val to = File(context.cacheDir, "files/${file.id}/${clean.removeSuffix(".${file.ext}").ifEmpty { "file" }}.${file.ext}")
    download(file, to)
    return to
}

private fun Context.hand(file: File, action: String) {
    val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
    val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension) ?: "application/octet-stream"
    val share = Intent.createChooser(Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null)
    if (action == Intent.ACTION_SEND) return startActivity(share)
    // Nothing here opens it: perhaps another app can take it.
    try { startActivity(Intent(action).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) } catch (_: ActivityNotFoundException) { startActivity(share) }
}

/** What one can do with a file: open it elsewhere, pass it on, or keep it where one chooses. */
@Composable
internal fun rememberFileMenu(transfer: (Float?) -> Unit): (FileLink, String) -> Unit {
    val shell = LocalShell.current
    val context = LocalContext.current
    val app = context.applicationContext
    var saving by remember { mutableStateOf<File?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val from = saving ?: return@rememberLauncherForActivityResult
        if (uri != null) shell.scope.attempt(shell) {
            withContext(Dispatchers.IO) {
                try { app.contentResolver.openOutputStream(uri)?.use { out -> from.inputStream().use { it.copyTo(out) } } } catch (e: IOException) { throw ApiException(e.message ?: app.getString(R.string.editor_file_not_saved), -1) }
            }
        }
    }
    val open = stringResource(R.string.editor_file_open); val share = stringResource(R.string.editor_file_share); val keep = stringResource(R.string.editor_file_save)
    return { file, name ->
        fun fetched(then: (File) -> Unit) = shell.scope.attempt(shell) {
            transfer(-1f)
            try { then(shell.tasker.local(app, file, name)) } finally { transfer(null) }
        }
        shell.menu(name) {
            listOf(
                MenuItem.Entry(open, { Icon(Icons.Rounded.FileOpen, null) }) { fetched { context.hand(it, Intent.ACTION_VIEW) } },
                MenuItem.Entry(share, { Icon(Icons.Rounded.Share, null) }) { fetched { context.hand(it, Intent.ACTION_SEND) } },
                MenuItem.Entry(keep, { Icon(Icons.Rounded.Download, null) }) { fetched { saving = it; save.launch(it.name) } },
            )
        }
    }
}

/** The address with the session, for the players of the system. They must not carry it to another server. */
private suspend fun Tasker.source(context: Context, file: FileLink): Pair<Uri, Map<String, String>> {
    if (mayBeSealed) return local(context, file, "play").toUri() to emptyMap()
    val url = absolute("/api/files/${file.id}.${file.ext}")
    return url.toUri() to mapOf("Cookie" to sessionFor(url).joinToString("; ") { "${it.name}=${it.value}" }, "android-allow-cross-domain-redirect" to "0")
}

@Composable
internal fun FileCard(file: FileLink, name: String, menu: () -> Unit) {
    var playing by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow)) {
        Row(
            Modifier.fillMaxWidth().clickable { if (file.kind == FileKind.Video) playing = true else menu() }.heightIn(min = 56.dp).padding(start = 16.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            when (file.kind) {
                FileKind.Video -> Icon(Icons.Rounded.PlayCircle, stringResource(R.string.editor_play), Modifier.size(36.dp), MaterialTheme.colorScheme.primary)
                FileKind.Audio -> Icon(Icons.Rounded.AudioFile, null, tint = MaterialTheme.colorScheme.primary)
                FileKind.Other -> Icon(Icons.Rounded.Description, null, tint = MaterialTheme.colorScheme.primary)
            }
            Text(name, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            IconButton(menu) { Icon(Icons.Rounded.MoreVert, stringResource(R.string.editor_file_more, name)) }
        }
        if (file.kind == FileKind.Audio) AudioPlayer(file)
    }
    if (playing) VideoDialog(file, name) { playing = false }
}

private fun clock(ms: Int) = "%d:%02d".format(ms / 60_000, ms / 1000 % 60)

@Composable
private fun AudioPlayer(file: FileLink) {
    val tasker = LocalShell.current.tasker
    val context = LocalContext.current
    var player by remember(file) { mutableStateOf<MediaPlayer?>(null) }
    var ready by remember(file) { mutableStateOf(false) }
    var failed by remember(file) { mutableStateOf(false) }
    var playing by remember(file) { mutableStateOf(false) }
    var at by remember(file) { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val sound = remember { context.getSystemService<AudioManager>() }
    val focus = remember(file) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(MEDIA)
            .setOnAudioFocusChangeListener { if (it < 0) { if (ready) player?.pause(); playing = false } }.build()
    }
    fun stop() { sound?.abandonAudioFocusRequest(focus); player?.release(); player = null; ready = false; playing = false }
    // Nothing is fetched before somebody wants to hear it.
    fun start() {
        val p = player ?: MediaPlayer().also { new ->
            player = new
            failed = false
            new.setAudioAttributes(MEDIA)
            new.setOnPreparedListener { ready = true; if (playing) it.start() }
            new.setOnCompletionListener { playing = false; at = 0 }
            new.setOnErrorListener { _, _, _ -> failed = true; stop(); true }
            scope.launch {
                try {
                    val (uri, headers) = tasker.source(context.applicationContext, file)
                    if (player !== new) return@launch
                    new.setDataSource(context, uri, headers)
                    new.prepareAsync()
                } catch (_: IOException) { failed = true; stop() } catch (_: ApiException) { failed = true; stop() }
            }
        }
        sound?.requestAudioFocus(focus)
        playing = true
        if (ready) p.start()
    }
    DisposableEffect(file) { onDispose { stop() } }
    LaunchedEffect(playing, ready) { while (playing && ready) { player?.let { at = it.currentPosition }; delay(250) } }
    val length = if (ready) player?.duration ?: 0 else 0
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 16.dp, bottom = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        FilledTonalIconButton({ if (playing) { if (ready) player?.pause(); playing = false } else start() }) {
            Icon(if (playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, stringResource(if (playing) R.string.editor_pause else R.string.editor_play))
        }
        if (failed) Text(stringResource(R.string.editor_cannot_play), Modifier.weight(1f), MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
        else {
            val label = stringResource(R.string.editor_position)
            Slider(at.toFloat(), { at = it.toInt(); player?.seekTo(at) }, Modifier.weight(1f).semantics { contentDescription = label }, enabled = ready, valueRange = 0f..maxOf(1, length).toFloat())
            Small("${clock(at)} / ${if (ready) clock(length) else "–:––"}")
        }
    }
}

private val MEDIA: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()

@Composable
private fun VideoDialog(file: FileLink, name: String, close: () -> Unit) {
    val tasker = LocalShell.current.tasker
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf<Boolean?>(null) }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black), Alignment.Center) {
            AndroidView({ context ->
                val video = VideoView(context)
                video.setMediaController(MediaController(context).apply { setAnchorView(video) })
                video.setOnPreparedListener { state = true; it.start() }
                video.setOnErrorListener { _, _, _ -> state = false; true }
                scope.launch { try { tasker.source(context.applicationContext, file).let { (uri, headers) -> video.setVideoURI(uri, headers) } } catch (_: ApiException) { state = false } }
                FrameLayout(context).apply { addView(video, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER)) }
            }, Modifier.fillMaxSize(), onRelease = { (it.getChildAt(0) as VideoView).stopPlayback() })
            if (state == null) CircularWavyProgressIndicator()
            if (state == false) Text(stringResource(R.string.editor_cannot_play), Modifier.padding(32.dp), Color.White)
            Row(Modifier.align(Alignment.TopCenter).background(Color.Black.copy(alpha = .45f)).fillMaxWidth().statusBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(close) { Icon(Icons.Rounded.Close, stringResource(R.string.editor_close), tint = Color.White) }
                Text(name, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
