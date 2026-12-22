package com.aiyu.tasker.engine.net

import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonElement
import okhttp3.OkHttpClient
import okio.BufferedSource
import java.util.concurrent.TimeUnit
import kotlin.math.min

/** Without a word for this long the stream is dead; the server pings more often. */
private const val SILENCE_S = 60L

/** The change events of the server while there is no live server (`/api/events`). Runs until it is cancelled. */
internal class Events(private val http: Http, private val file: String?) {
    private val client: OkHttpClient = http.client.newBuilder().readTimeout(SILENCE_S, TimeUnit.SECONDS).callTimeout(0, TimeUnit.SECONDS).build()

    /** `lost` gets the status the server answered with, or 0. */
    suspend fun run(ready: () -> Unit, event: (JsonElement) -> Unit, lost: (Int) -> Unit): Nothing {
        var wait = 1_000L
        while (true) {
            var status = 0
            var renew = false
            try {
                val path = "/api/events?client=${http.clientId}${if (file == null) "" else "&file=${part(file)}"}"
                Http(client, http.clientId).also { it.server = http.server }.answer(http.request(path).build()) { response ->
                    status = response.code
                    if (response.isSuccessful) read(response.body.source()) { name, data ->
                        when (name) {
                            "ready" -> { wait = 1_000L; ready() }
                            // The server ends each stream after a while; that is no loss of connection.
                            "renew" -> renew = true
                            null -> runCatching { json.parseToJsonElement(data) }.onSuccess(event)
                        }
                    }
                }
                status = if (status == 200) 0 else status
            } catch (_: ApiException) {
            }
            if (renew) {
                delay(250)
                continue
            }
            lost(status)
            delay(wait)
            wait = min(wait * 2, 30_000)
        }
    }
}

/** Server-sent events: `event:` and `data:` lines, an empty line ends one. */
internal fun read(from: BufferedSource, hear: (name: String?, data: String) -> Unit) {
    var name: String? = null
    val data = StringBuilder()
    while (true) {
        val line = from.readUtf8Line() ?: return
        when {
            line.isEmpty() -> {
                if (name != null || data.isNotEmpty()) hear(name, data.toString())
                name = null
                data.clear()
            }
            line.startsWith("event:") -> name = line.substring(6).trim()
            line.startsWith("data:") -> data.append(if (data.isEmpty()) "" else "\n").append(line.substring(5).removePrefix(" "))
        }
    }
}
