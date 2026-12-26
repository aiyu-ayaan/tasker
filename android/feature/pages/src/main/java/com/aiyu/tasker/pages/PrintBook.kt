package com.aiyu.tasker.pages

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.util.Base64
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.Maturity
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.Shell
import io.ratex.RaTeXEngine
import io.ratex.RaTeXFontLoader
import io.ratex.RaTeXRenderer
import java.io.ByteArrayOutputStream
import kotlin.math.ceil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request

/** The one being printed: nothing else holds it while the system dialog reads from it. Gone afterwards, as it has the whole text. */
private var printing: WebView? = null

/**
 * Builds the design book on the phone and hands it to the printing of the system, where it can be saved as PDF.
 * [context] has to be that of the screen.
 */
internal suspend fun printBook(context: Context, shell: Shell, state: TaskerState, book: Book, onlySettled: Boolean) {
    val ws = state.ws ?: return
    val project = ws.project(book.projectId)
    val name = project?.name.orEmpty()
    val res = context.resources
    val words = PrintWords(res.getString(R.string.print_pillar), res.getString(R.string.glossary), res.getString(R.string.print_decision))
    val sub = res.getString(R.string.print_sub, book.sections.size, book.sections.count { it.maturity == Maturity.Settled })
    val numbers = book.sections.associate { it.task.ref to "§${it.num} ${it.task.title}" }
    var missing = false
    val html = withContext(Dispatchers.IO) {
        // Through the client of the app, which is signed in and opens what is sealed.
        fun picture(src: String): String? {
            val url = if (src.startsWith("/")) shell.tasker.absolute(src) else src
            // Pictures from elsewhere are left to the printer to load.
            if (!url.startsWith(shell.tasker.absolute("/"))) return url.takeIf { it.startsWith("https://") || it.startsWith("http://") }
            return runCatching {
                shell.tasker.client.newCall(Request.Builder().url(url).build()).execute().use { r ->
                    // 204: a drawing that is still empty.
                    if (r.code != 200) { if (r.code != 204) missing = true; null }
                    else "data:${r.header("Content-Type") ?: "image/webp"};base64," + Base64.encodeToString(r.body.bytes(), Base64.NO_WRAP)
                }
            }.onFailure { missing = true }.getOrNull()
        }
        bookHtml(
            name, sub, project?.coverImageId?.let { picture("/api/bilder/$it") }, book, onlySettled, words,
            PrintSources(
                ref = { n -> numbers[n] ?: (ws.tasks.find { it.ref == n } ?: ws.milestones.find { it.ref == n })?.title ?: state.boot?.refStubs?.find { it.ref == n }?.title },
                pageTitle = { id -> state.pages.find { it.id == id }?.title?.ifBlank { null } },
                pageText = { id -> state.boot?.notes?.find { it.id == id }?.desc },
                picture = ::picture,
                drawing = { section, drawing -> picture(shell.tasker.drawingUrl(section, drawing, false)) },
                formula = { tex -> formulaPicture(context, tex) },
            ),
        )
    }
    if (missing) Toast.makeText(context, R.string.print_missing, Toast.LENGTH_LONG).show()
    shell.tasker.count("export_done", mapOf("format" to "print"), project?.id)
    val web = WebView(context)
    printing = web
    web.webViewClient = object : WebViewClient() {
        override fun onPageFinished(view: WebView, url: String?) {
            val pages = view.createPrintDocumentAdapter(name)
            val once = object : PrintDocumentAdapter() {
                override fun onStart() = pages.onStart()
                override fun onLayout(old: PrintAttributes?, new: PrintAttributes?, cancel: CancellationSignal?, done: LayoutResultCallback?, extras: Bundle?) = pages.onLayout(old, new?.let(::withMargins), cancel, done, extras)
                override fun onWrite(ranges: Array<out PageRange>?, to: ParcelFileDescriptor?, cancel: CancellationSignal?, done: WriteResultCallback?) = pages.onWrite(ranges, to, cancel, done)
                override fun onFinish() {
                    pages.onFinish()
                    if (printing === view) printing = null
                    view.destroy()
                }
            }
            (context.getSystemService(Context.PRINT_SERVICE) as PrintManager).print(name, once, PrintAttributes.Builder().build())
        }
    }
    web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
}

/** 15 mm at least: the PDF printer of Android asks for none at all. */
private fun withMargins(a: PrintAttributes): PrintAttributes {
    val least = 590
    val m = a.minMargins ?: PrintAttributes.Margins.NO_MARGINS
    return PrintAttributes.Builder().apply {
        a.mediaSize?.let(::setMediaSize)
        a.resolution?.let(::setResolution)
        if (a.colorMode != 0) setColorMode(a.colorMode)
        if (a.duplexMode != 0) setDuplexMode(a.duplexMode)
        setMinMargins(PrintAttributes.Margins(maxOf(m.leftMils, least), maxOf(m.topMils, least), maxOf(m.rightMils, least), maxOf(m.bottomMils, least)))
    }.build()
}

/** An equation in black as a picture, drawn as the editor does it; `null` leaves its source in the text. */
private fun formulaPicture(context: Context, tex: String): String? = if (tex.isBlank() || tex.length > 4000) null else runCatching {
    RaTeXFontLoader.ensureLoaded(context)
    val drawn = RaTeXRenderer(RaTeXEngine.parseBlocking(tex, color = Color.BLACK), 32f, RaTeXFontLoader::getTypeface)
    val width = ceil(drawn.widthPx).toInt()
    val height = ceil(drawn.totalHeightPx).toInt()
    if (width !in 1..4000 || height !in 1..4000) return null
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    drawn.draw(Canvas(bitmap))
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
}.getOrNull()
