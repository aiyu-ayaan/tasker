package com.aiyu.tasker.library

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.*
import androidx.activity.compose.BackHandler
import androidx.compose.ui.platform.LocalContext
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.compose.rememberLauncherForActivityResult
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import java.io.ByteArrayInputStream

/** The web app saves a drawing a moment after the last stroke: it lives on this long after it left the screen. */
private const val SAVE_MS = 5000L

private val PICTURES = setOf(".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg")

/** Counts the open ones: only the last to go takes the session with it. */
private var open = 0

/**
 * The task on the web app of one's own server, whose editor for drawings has no native counterpart. The page gets the
 * session of the app, and nothing from another origin may load in it.
 */
@Composable
fun DrawingEditor(ownerId: String, name: String, onBack: () -> Unit) {
    val tasker = LocalShell.current.tasker
    var web by remember { mutableStateOf<WebView?>(null) }
    var inPage by remember { mutableStateOf(false) }
    var progress by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    // The page waits for an answer to each question, `null` too: without one it never asks again.
    var waiting by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val context = LocalContext.current
    val again = stringResource(R.string.drawing_pick_again)
    fun answer(picked: List<Uri>) {
        val ask = waiting
        waiting = null
        // The activity was made anew while the picker was open: the page that asked is gone.
        if (ask == null) { if (picked.isNotEmpty()) Toast.makeText(context, again, Toast.LENGTH_LONG).show() }
        else ask.onReceiveValue(picked.toTypedArray().takeIf { it.isNotEmpty() })
    }
    val one = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { answer(listOfNotNull(it)) }
    val several = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { answer(it) }
    fun pick(ask: ValueCallback<Array<Uri>>, many: Boolean) {
        waiting?.onReceiveValue(null)
        waiting = ask
        (if (many) several else one).launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
    // The first step back closes the drawing in the page, which saves it.
    // Otherwise the screen's own back handles it, with the page following the finger.
    BackHandler(inPage) { web?.goBack() }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.Rounded.Close, stringResource(R.string.close), tint = MaterialTheme.colorScheme.onSurface) }
            Text(stringResource(R.string.drawing_editor_hint), Modifier.weight(1f), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        }
        if (progress < 100 && !failed) LinearProgressIndicator({ progress / 100f }, Modifier.fillMaxWidth())
        if (failed) Text(stringResource(R.string.load_failed), Modifier.padding(16.dp), MaterialTheme.colorScheme.error)
        else AndroidView({ context ->
            open++
            webView(context, tasker, { progress = it }, ::pick, { inPage = it }, onBack) { failed = true }.also { web = it; it.loadUrl(tasker.absolute("/all/$ownerId?drawing=${Uri.encode(name)}")) }
        }, Modifier.fillMaxSize(), onRelease = { view ->
            // Not posted to the view: one that is on no screen would not run it.
            Handler(Looper.getMainLooper()).postDelayed({
                view.destroy()
                if (--open == 0) CookieManager.getInstance().run { removeAllCookies(null); flush() }.also { WebStorage.getInstance().deleteAllData() }
            }, SAVE_MS)
        })
    }
}

@SuppressLint("SetJavaScriptEnabled")
private fun webView(context: android.content.Context, tasker: Tasker, onProgress: (Int) -> Unit, pick: (ValueCallback<Array<Uri>>, many: Boolean) -> Unit, onHistory: (Boolean) -> Unit, onClosed: () -> Unit, onGone: () -> Unit) = WebView(context).apply {
    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        setGeolocationEnabled(false)
    }
    val server = tasker.absolute("/")
    CookieManager.getInstance().run {
        setAcceptThirdPartyCookies(this@apply, false)
        for (c in tasker.sessionFor(server)) setCookie(server, c.toString())
    }
    fun allowed(url: Uri) = tasker.isOurs(url.toString()) || url.scheme == "data" || url.scheme == "blob"
    webViewClient = object : WebViewClient() {
        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            // The page says so when its editor was closed.
            if (url?.endsWith("#closed") == true) onClosed() else onHistory(view.canGoBack())
        }
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !tasker.isOurs(request.url.toString())
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (allowed(request.url)) null else WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) { if (request.isForMainFrame) onGone() }
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { onGone(); return true }
    }
    webChromeClient = object : WebChromeClient() {
        override fun onProgressChanged(view: WebView, now: Int) = onProgress(now)
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            // Only pictures; to open a drawing file there is no chooser.
            if (params.acceptTypes.none { it.isBlank() || "image" in it || it in PICTURES }) return false
            pick(callback, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            return true
        }
    }
}
