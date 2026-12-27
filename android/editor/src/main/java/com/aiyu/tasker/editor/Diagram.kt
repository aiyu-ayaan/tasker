package com.aiyu.tasker.editor

import android.annotation.SuppressLint
import android.webkit.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.aiyu.tasker.engine.text.Line
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonPrimitive

/** The word behind ``` that makes a code block a diagram, as in `src/shared/diagrams.ts`. */
internal const val DIAGRAM = "mermaid"

internal val Line.isDiagram: Boolean get() = type == "code_block" && params.substringBefore(' ').equals(DIAGRAM, ignoreCase = true)

/** How a drawing came out. The page of the web view calls it, on a thread of its own. */
private class Outcome {
    /** Width and height the drawing has by itself. */
    var size by mutableStateOf<Pair<Float, Float>?>(null)
    var error by mutableStateOf<String?>(null)
    var ready by mutableStateOf(false)

    @JavascriptInterface fun drawn(w: Float, h: Float) { size = w.coerceAtLeast(1f) to h.coerceAtLeast(1f); error = null }
    @JavascriptInterface fun failed(why: String) { error = why }
}

/** The diagram below its source: fitted into the width, and large after a tap. What cannot be read yet says why. */
@Composable
internal fun Diagram(source: String, modifier: Modifier = Modifier) {
    if (source.isBlank()) return
    val out = remember { Outcome() }
    var large by remember { mutableStateOf(false) }
    val label = stringResource(R.string.editor_diagram_alt, source.take(300))
    Column(modifier.fillMaxWidth()) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // Nothing drawn yet: room for it while it is on its way, none if it cannot be read.
            val (w, h) = out.size ?: (300f to if (out.error == null) 120f else 0f)
            Box(Modifier.fillMaxWidth().height((h * (maxWidth.value / w).coerceAtMost(1f)).dp)) {
                Drawing(source, out, large = false, Modifier.fillMaxSize())
                // Above the drawing, so that a finger on it scrolls the page.
                Box(Modifier.matchParentSize().semantics { contentDescription = label }.clickable(out.size != null, stringResource(R.string.editor_diagram_large), Role.Button) { large = true })
            }
        }
        out.error?.let { Text(stringResource(R.string.editor_diagram_bad, it), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
    }
    if (large) Dialog({ large = false }, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
            Drawing(source, remember { Outcome() }, large = true, Modifier.fillMaxSize())
            IconButton({ large = false }, Modifier.align(Alignment.TopEnd).padding(8.dp)) { Icon(Icons.Rounded.Close, stringResource(R.string.editor_close)) }
        }
    }
}

/** Mermaid in a web view of its own, which holds nothing but the page in `assets/diagram` and reaches no network. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun Drawing(source: String, out: Outcome, large: Boolean, modifier: Modifier) {
    val dark = MaterialTheme.colorScheme.surface.luminance() < .5f
    var web by remember { mutableStateOf<WebView?>(null) }
    var first by remember { mutableStateOf(true) }
    LaunchedEffect(web, out.ready, source, dark) {
        if (!out.ready) return@LaunchedEffect
        // While somebody writes, not after each letter.
        if (first) first = false else delay(400)
        web?.evaluateJavascript("draw(${JsonPrimitive(source).toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")}, $dark, $large)", null)
    }
    AndroidView({ context ->
        WebView(context).apply {
            // Else the page takes its height from what is in it, and nothing stands in the middle.
            layoutParams = android.view.ViewGroup.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(0)
            settings.apply {
                javaScriptEnabled = true
                blockNetworkLoads = true
                allowFileAccess = false
                allowContentAccess = false
                useWideViewPort = true
                builtInZoomControls = large
                displayZoomControls = false
            }
            isVerticalScrollBarEnabled = large
            isHorizontalScrollBarEnabled = large
            addJavascriptInterface(out, "app")
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) { out.ready = true }
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                // Else the whole app goes down with it.
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { web = null; out.failed("WebView"); return true }
            }
            loadUrl("file:///android_asset/diagram/index.html")
            web = this
        }
    }, modifier, onRelease = { it.destroy() })
}
