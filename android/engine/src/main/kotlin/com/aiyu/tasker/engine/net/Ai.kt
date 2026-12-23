package com.aiyu.tasker.engine.net

import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/** `cut`: the answer became too long and stops in the middle. `left`: prompts today, `null` is unlimited. */
internal class AiAnswered(val cut: Boolean, val left: Int?)

/** The server asks one provider after the other, and waits a minute for each. */
private const val WAIT_MIN = 5L

/** Asks the AI; the other end is `POST /ai` in `src/server/routes.ts`. `onText` gets each piece, on a thread of OkHttp. */
internal suspend fun Http.askAi(id: String, action: String, text: String, more: String, onText: (String) -> Unit): AiAnswered {
    val body = obj("id" to id, "action" to action, "text" to text, "more" to more).toString().toRequestBody("application/json".toMediaType())
    val patient = client.newBuilder().readTimeout(WAIT_MIN, TimeUnit.MINUTES).callTimeout(0, TimeUnit.SECONDS).build()
    return answer(request("/api/ai").post(body).build(), patient) { response ->
        fun line(s: String?) = s?.let { runCatching { json.parseToJsonElement(it) }.getOrNull() } as? JsonObject
        fun JsonObject.said(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull
        if (!response.isSuccessful) throw ApiException(line(response.body.string())?.said("error") ?: "HTTP ${response.code}", response.code)
        while (true) {
            val l = line(response.body.source().readUtf8Line()) ?: break
            l.said("error")?.let { throw ApiException(it, 502) }
            if ("done" in l) return@answer AiAnswered(l["cut"]?.jsonPrimitive?.booleanOrNull == true, response.header("x-ai-left")?.toIntOrNull())
            onText(l.said("text").orEmpty())
        }
        // Without the last line the connection broke.
        throw ApiException("", 0)
    }
}
