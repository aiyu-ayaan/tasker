package com.aiyu.tasker.library

import com.aiyu.tasker.ui.parts.dialogBack
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.aiyu.tasker.editor.MarkdownField
import com.aiyu.tasker.editor.rememberEditorServices
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.store.Phase
import com.aiyu.tasker.ui.Layer
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.Small
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request

/** What is known about new versions, one for the app: the settings and the offer at start show the same download. */
private object Updates {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val http = OkHttpClient()

    /** `null`: nothing newer, if [asked]. */
    var offer by mutableStateOf<AppUpdate?>(null)
        private set
    var asked by mutableStateOf(false)
        private set
    var checking by mutableStateOf(false)
        private set
    var progress by mutableStateOf<Float?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    /** The offer at start was closed; it stays so for this run. */
    var offered = false

    fun installed(context: Context) = context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
    private fun prefs(context: Context) = context.getSharedPreferences("updates", Context.MODE_PRIVATE)

    fun auto(context: Context) = prefs(context).getBoolean("auto", true)
    fun setAuto(context: Context, on: Boolean) = prefs(context).edit().putBoolean("auto", on).apply()
    fun channel(context: Context) = UpdateChannel.entries.firstOrNull { it.name == prefs(context).getString("channel", null) } ?: channelOf(installed(context))
    fun skipped(context: Context): String? = prefs(context).getString("skipped", null)
    fun skip(context: Context, version: String) = prefs(context).edit().putString("skipped", version).apply()

    fun setChannel(context: Context, channel: UpdateChannel) {
        prefs(context).edit().putString("channel", channel.name).apply()
        // What was on offer came from the old channel.
        offer = null
        asked = false
        check(context)
    }

    fun check(context: Context) {
        if (checking || progress != null) return
        checking = true
        error = null
        val installed = installed(context)
        val channel = channel(context)
        scope.launch {
            try {
                offer = withContext(Dispatchers.IO) {
                    http.newCall(Request.Builder().url(RELEASES_URL).header("Accept", "application/vnd.github+json").build()).execute().use {
                        if (!it.isSuccessful) throw IOException("GitHub: HTTP ${it.code}")
                        pickUpdate(it.body.string(), installed, channel)
                    }
                }
                asked = true
            } catch (e: IOException) {
                error = e.message
            } catch (e: IllegalArgumentException) { // an answer that is no list of releases
                error = e.message
            } finally {
                checking = false
            }
        }
    }

    /** Downloads the APK and hands it to the system, which checks its signature and asks before it installs. */
    fun install(context: Context) {
        val update = offer ?: return
        if (progress != null) return
        progress = 0f
        error = null
        val app = context.applicationContext
        scope.launch {
            try {
                val file = withContext(Dispatchers.IO) { download(app, update) }
                val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
                app.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
            } catch (e: IOException) {
                error = e.message
            } finally {
                progress = null
            }
        }
    }

    private fun download(context: Context, update: AppUpdate): File {
        val folder = File(context.cacheDir, "updates").apply { deleteRecursively(); mkdirs() }
        val part = File(folder, "part")
        http.newCall(Request.Builder().url(update.url).build()).execute().use { response ->
            if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
            val total = response.body.contentLength()
            var done = 0L
            response.body.byteStream().use { from ->
                part.outputStream().use { to ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val n = from.read(buffer)
                        if (n < 0) break
                        to.write(buffer, 0, n)
                        done += n
                        if (total > 0) progress = done.toFloat() / total
                    }
                }
            }
            if (total >= 0 && done != total) throw IOException(context.getString(R.string.update_download_cut_off))
        }
        return File(folder, "Tasker.apk").also { if (!part.renameTo(it)) throw IOException(context.getString(R.string.update_download_save_failed)) }
    }
}

/** How far the download is, and what went wrong with it or with the check. */
@Composable
private fun Progress() {
    Updates.progress?.let {
        Small(stringResource(R.string.update_downloading, (it * 100).toInt()))
        LinearProgressIndicator({ it }, Modifier.fillMaxWidth())
    }
    Updates.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
}

/** The settings screen about new versions. */
@Composable
internal fun UpdateBlock() {
    val context = LocalContext.current
    var auto by remember { mutableStateOf(Updates.auto(context)) }
    var channel by remember { mutableStateOf(Updates.channel(context)) }
    LaunchedEffect(Unit) { if (auto) Updates.check(context) }
    val offer = Updates.offer
    if (offer != null) Block(stringResource(R.string.update_available, offer.version)) {
        Small(stringResource(R.string.update_installed, Updates.installed(context)))
        if (Updates.progress == null) Button({ Updates.install(context) }, Modifier.fillMaxWidth()) { Text(stringResource(R.string.update_install)) }
        Progress()
    }
    Block(null) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(stringResource(R.string.update_auto)); Text(stringResource(R.string.update_auto_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            Switch(auto, { auto = it; Updates.setAuto(context, it) })
        }
        Text(stringResource(R.string.update_channel))
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            val names = listOf(R.string.update_alpha, R.string.update_beta, R.string.update_stable)
            UpdateChannel.entries.forEachIndexed { i, c ->
                SegmentedButton(c == channel, { channel = c; Updates.setChannel(context, c) }, SegmentedButtonDefaults.itemShape(i, names.size), enabled = Updates.progress == null) { Text(stringResource(names[i])) }
            }
        }
        if (offer == null) {
            Text(stringResource(if (Updates.asked) R.string.update_current else R.string.update_unchecked), style = MaterialTheme.typography.titleSmall)
            Progress()
            FilledTonalButton({ Updates.check(context) }, enabled = !Updates.checking) { Text(stringResource(R.string.update_check)) }
        }
    }
    if (offer != null && offer.notes.isNotBlank()) {
        SectionTitle(stringResource(R.string.update_new))
        // Notes belong to no project; it only matters to the editor for uploads and names.
        MarkdownField(offer.notes.trim(), {}, rememberEditorServices(""), true, "", Modifier.fillMaxWidth().padding(horizontal = 4.dp))
    }
}

/** Offers a new version once at start; "Later" is remembered for that version. */
@Composable
fun UpdatePrompt() {
    val context = LocalContext.current
    var closed by remember { mutableStateOf(Updates.offered) }
    LaunchedEffect(Unit) {
        if (!Updates.offered && Updates.auto(context)) Updates.check(context)
    }
    // Nothing at start: a later check by hand belongs to the About screen, not to a dialog over it.
    LaunchedEffect(Updates.asked) { if (Updates.asked && Updates.offer == null) { Updates.offered = true; closed = true } }
    val shell = LocalShell.current
    // The settings can only be opened once signed in.
    val canOpen = shell.tasker.state.collectAsState().value.phase is Phase.Open
    val offer = Updates.offer ?: return
    if (closed || !Updates.auto(context) || offer.version == Updates.skipped(context)) return
    fun close() { closed = true; Updates.offered = true }
    AlertDialog(
        onDismissRequest = ::close,
        modifier = Modifier.dialogBack(::close),
        title = { Text(stringResource(R.string.update_available, offer.version)) },
        text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { Text(stringResource(R.string.update_installed, Updates.installed(context))); Progress() } },
        confirmButton = { TextButton({ Updates.install(context) }, enabled = Updates.progress == null) { Text(stringResource(R.string.update_install)) } },
        dismissButton = {
            TextButton({ Updates.skip(context, offer.version); close() }) { Text(stringResource(R.string.update_later)) }
            if (canOpen) TextButton({ close(); shell.open(Layer.SettingsPart(Layer.SettingsPart.Part.Updates)) }) { Text(stringResource(R.string.update_new)) }
        },
    )
}
