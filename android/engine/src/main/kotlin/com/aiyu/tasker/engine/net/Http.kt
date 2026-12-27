package com.aiyu.tasker.engine.net

import com.aiyu.tasker.engine.seal.Sealer
import com.aiyu.tasker.engine.seal.bringTexts
import com.aiyu.tasker.engine.seal.crossings
import com.aiyu.tasker.engine.store.Storage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.json.*
import kotlinx.serialization.serializer
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal const val CLIENT_HEADER = "x-tasker-client"

internal val json = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    // Undoing writes old values back, also those that are the default.
    encodeDefaults = true
}

private val JSON_TYPE = "application/json".toMediaType()

/** Keeps the session over restarts; a cookie without an end is gone with the app, as in a browser. */
internal class SessionCookies(private val storage: Storage) : CookieJar {
    private val cookies = ArrayList<Cookie>()

    init {
        storage.get(KEY)?.let { runCatching { json.parseToJsonElement(it).jsonArray }.getOrNull() }?.forEach { e ->
            val (url, cookie) = e.jsonArray.map { it.jsonPrimitive.content }
            Cookie.parse(url.toHttpUrl(), cookie)?.let(cookies::add)
        }
    }

    @Synchronized
    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val now = System.currentTimeMillis()
        return cookies.filter { it.expiresAt > now && it.matches(url) }
    }

    /** The server only wants its session back over https, but is not reached that way. */
    @Synchronized
    fun withheld(url: HttpUrl): Boolean = !url.isHttps && loadForRequest(url).isEmpty() && cookies.any { it.secure && it.matches(url.newBuilder().scheme("https").build()) }

    @Synchronized
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        for (c in cookies) {
            this.cookies.removeAll { it.name == c.name && it.domain == c.domain && it.path == c.path }
            if (c.expiresAt > System.currentTimeMillis()) this.cookies.add(c)
        }
        store()
    }

    @Synchronized
    fun clear() {
        cookies.clear()
        store()
    }

    private fun store() {
        val kept = cookies.filter { it.persistent }.map { c ->
            JsonArray(listOf("${if (c.secure) "https" else "http"}://${c.domain}/", c.toString()).map(::JsonPrimitive))
        }
        storage.put(KEY, if (kept.isEmpty()) null else JsonArray(kept).toString())
    }

    private companion object {
        const val KEY = "cookies"
    }
}

/** Requests to the server at [server], with the session and the id of this client. */
internal class Http(val client: OkHttpClient, val clientId: String, val sealer: Sealer = Sealer()) {
    @Volatile
    var server: HttpUrl? = null

    fun url(path: String): HttpUrl = server?.resolve(path) ?: throw ApiException("No server", 0)

    fun request(path: String): Request.Builder = Request.Builder().url(url(path)).header(CLIENT_HEADER, clientId)

    /** What a direct change waits for, so that what is still on its way goes first. */
    var ahead: suspend () -> Unit = {}

    /**
     * What belongs to an encrypted project leaves sealed and comes back opened. `key`: the server does a change with the
     * same one only once. `queued`: it is part of what [ahead] waits for. [raw]: see [call].
     */
    suspend fun send(method: String, path: String, given: JsonElement? = null, key: String? = null, queued: Boolean = key != null, raw: (JsonObject) -> Unit = {}): JsonElement {
        if (method != "GET" && !queued) ahead()
        val body = if (given is JsonObject && sealer.any) {
            val moves = sealer.crossings(path, given)
            val whole = if (moves.isEmpty()) given else JsonObject(given + ("moving" to sealer.bringTexts(moves, this, queued)))
            withContext(Dispatchers.Default) { sealer.seal(path, whole) }
        } else given
        val request = request(path).method(method, body?.toString()?.toRequestBody(JSON_TYPE) ?: if (method in NEED_BODY) EMPTY else null)
        key?.let { request.header("idempotency-key", it) }
        return call(request.build(), raw)
    }

    /** [raw] gets the answer as the server sent it, without the keys of encrypted projects. */
    suspend fun call(request: Request, raw: (JsonObject) -> Unit = {}): JsonElement {
        val (code, text, came) = answer(request) { response ->
            val text = response.body.string()
            Triple(response.code, text, runCatching { json.parseToJsonElement(text) }.getOrNull())
        }
        val concerns = came != null && sealer.concerns(text)
        if (concerns) sealer.learn(came!!)
        if (request.url.encodedPath.endsWith("/api/bootstrap")) ((came as? JsonObject)?.get("keys") as? JsonObject)?.let(sealer::takeKeys)
        val parsed = if (came != null && concerns) {
            withContext(Dispatchers.Default) { sealer.open(came) }
        } else came
        if (code !in 200..299) {
            val said = parsed as? JsonObject
            throw ApiException(
                (said?.get("error") as? JsonPrimitive)?.contentOrNull ?: "HTTP $code",
                code,
                said?.get("current")?.takeIf { it !is JsonNull },
                (said?.get("ask") as? JsonPrimitive)?.contentOrNull,
                (said?.get("reconnect") as? JsonPrimitive)?.booleanOrNull == true,
            )
        }
        (came as? JsonObject)?.let { raw(JsonObject(it - "keys")) }
        // A proxy or a sign-in page in between answers with something else.
        return parsed as? JsonObject ?: throw ApiException("HTTP $code: not a Tasker server", code)
    }

    /** Reads the answer on a thread of OkHttp; `status` 0 if there was none. */
    suspend fun <T> answer(request: Request, on: OkHttpClient = client, read: (Response) -> T): T = suspendCancellableCoroutine { waiting ->
        val call = on.newCall(request)
        waiting.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = waiting.resumeWithException(unreachable(e))
            override fun onResponse(call: Call, response: Response) {
                val result = runCatching { response.use(read) }
                result.fold({ waiting.resume(it) }) { waiting.resumeWithException(if (it is IOException) unreachable(it) else it) }
            }
        })
    }

    private fun unreachable(e: IOException) = ApiException(e.message ?: e.javaClass.simpleName, 0)

    suspend fun <T> decode(what: DeserializationStrategy<T>, from: JsonElement): T =
        withContext(Dispatchers.Default) { json.decodeFromJsonElement(what, from) }

    suspend inline fun <reified T> get(path: String): T = decode(serializer<T>(), send("GET", path))
    suspend inline fun <reified T> post(path: String, body: JsonElement? = null): T = decode(serializer<T>(), send("POST", path, body))

    private companion object {
        val NEED_BODY = setOf("POST", "PUT", "PATCH")
        val EMPTY = ByteArray(0).toRequestBody()
    }
}

internal fun obj(vararg pairs: Pair<String, Any?>): JsonObject = JsonObject(pairs.associate { (k, v) -> k to toJson(v) })

internal fun toJson(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is String -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Iterable<*> -> JsonArray(v.map(::toJson))
    else -> error("No JSON for ${v.javaClass}")
}

/** For values that come from texts or links and go into an address. */
internal fun part(s: String): String = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")
