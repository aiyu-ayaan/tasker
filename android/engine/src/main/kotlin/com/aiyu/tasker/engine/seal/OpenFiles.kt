package com.aiyu.tasker.engine.seal

import com.aiyu.tasker.engine.net.json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody

/** Sealed pictures and files are opened on their way in, so whoever shows or downloads them needs to know nothing of it. */
internal class OpenFiles(private val sealer: Sealer) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val ask = chain.request()
        if (ask.url.encodedPath == "/api/zeichnungsbild" && sealer.projectOf(ask.url.queryParameter("taskId") ?: ask.url.queryParameter("milestoneId")) != null) return drawing(chain, ask)
        val r = chain.proceed(ask)
        if (r.code != 200 || r.header("X-Sealed") == null) return r
        val type = r.body.contentType()
        val data = r.body.bytes()
        val project = bytesSealedFor(data)
        val plain = if (project == null) data else sealer.keyOf(project)?.let { runCatching { openFile(it, project, data) }.getOrNull() }
        // Without the key there is no picture; the sealed bytes must not be kept as if they were one.
        return if (plain == null) r.newBuilder().code(423).message("Locked").body(ByteArray(0).toResponseBody()).build()
        else r.newBuilder().removeHeader("Content-Length").body(plain.toResponseBody(type)).build()
    }

    /** The server cannot draw what it cannot read, but the drawing carries itself as an SVG. */
    private fun drawing(chain: Interceptor.Chain, ask: Request): Response {
        val url = ask.url.newBuilder().encodedPath("/api/drawings").query(null)
        for (k in listOf("taskId", "milestoneId")) ask.url.queryParameter(k)?.let { url.addQueryParameter(k, it) }
        val r = chain.proceed(ask.newBuilder().url(url.build()).build())
        if (r.code != 200) return r
        val name = ask.url.queryParameter("name")
        val svg = runCatching {
            sealer.open(json.parseToJsonElement(r.body.string())).jsonObject.getValue("drawings").jsonArray.map { it.jsonObject }.first { it["name"].string() == name }["svg"].string()
        }.getOrNull()?.takeIf { it.startsWith("<svg") }
        // On white: Android's SVG knows no filters, and the web makes the dark version with one.
        val onWhite = svg?.replaceFirst(">", "><rect width=\"100%\" height=\"100%\" fill=\"#fff\"/>").orEmpty()
        return r.newBuilder().code(if (svg == null) 204 else 200).removeHeader("Content-Length").header("Content-Type", "image/svg+xml").body(onWhite.toResponseBody("image/svg+xml".toMediaType())).build()
    }
}
