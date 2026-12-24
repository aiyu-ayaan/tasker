package com.aiyu.tasker.engine.net

import com.aiyu.tasker.engine.store.Storage
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Headers.Companion.headersOf
import okhttp3.OkHttpClient
import okio.Buffer
import org.junit.Assert.*
import org.junit.Test

class MemoryStorage(private val keystore: Boolean = false) : Storage {
    val map = java.util.concurrent.ConcurrentHashMap<String, String>()
    override fun get(key: String): String? = map[key]
    override fun put(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
    private fun turned(data: ByteArray) = ByteArray(data.size) { (data[it].toInt() xor 0x5a).toByte() }.takeIf { keystore }
    override fun shut(data: ByteArray) = turned(data)
    override fun open(data: ByteArray) = turned(data)
}

class HttpTest {
    private fun http(storage: Storage, server: MockWebServer) =
        Http(OkHttpClient.Builder().cookieJar(SessionCookies(storage)).build(), "me").also { it.server = server.url("/") }

    @Test
    fun sessionAndErrors() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            val storage = MemoryStorage()
            server.enqueue(MockResponse(200, headersOf("Set-Cookie", "tasker_session=abc; Path=/; Max-Age=3600; HttpOnly", "Set-Cookie", "short=1; Path=/"), "{}"))
            server.enqueue(MockResponse(409, body = """{"error":"stale","current":{"version":3}}"""))
            server.enqueue(MockResponse(200, body = "<html>"))
            http(storage, server).send("POST", "/api/login", obj("email" to "a"))
            val first = server.takeRequest()
            assertEquals("me", first.headers[CLIENT_HEADER])
            assertEquals("""{"email":"a"}""", first.body?.utf8())

            val again = http(storage, server)
            val e = runCatching { again.send("GET", "/api/me") }.exceptionOrNull() as ApiException
            assertEquals(409, e.status)
            assertEquals("stale", e.message)
            assertEquals("3", e.current!!.jsonObject["version"].toString())
            assertEquals("tasker_session=abc", server.takeRequest().headers["Cookie"])

            assertTrue(runCatching { again.send("GET", "/x") }.exceptionOrNull() is ApiException)
            server.close()
            assertEquals(0, (runCatching { again.send("GET", "/x") }.exceptionOrNull() as ApiException).status)
        }
    }

    @Test
    fun aiAnswersPieceByPiece() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            val http = http(MemoryStorage(), server)
            suspend fun ask(got: ArrayList<String>) = runCatching { http.askAi("n1", "fix", "Teh", "") { got.add(it) } }
            server.enqueue(MockResponse(200, headersOf("x-ai-left", "4"), "{\"text\":\"The \"}\n{\"text\":\"end\"}\n{\"done\":true,\"cut\":true}\n"))
            val got = ArrayList<String>()
            val end = ask(got).getOrThrow()
            assertEquals(listOf("The ", "end"), got)
            assertTrue(end.cut)
            assertEquals(4, end.left)
            assertEquals("""{"id":"n1","action":"fix","text":"Teh","more":""}""", server.takeRequest().body?.utf8())

            server.enqueue(MockResponse(200, body = "{\"text\":\"Half\"}\n"))
            assertEquals("broken off", 0, (ask(got).exceptionOrNull() as ApiException).status)
            server.enqueue(MockResponse(200, body = "{\"text\":\"Half\"}\n{\"error\":\"It broke\"}\n"))
            assertEquals("It broke", ask(got).exceptionOrNull()!!.message)
            server.enqueue(MockResponse(429, body = """{"error":"Nothing left"}"""))
            assertEquals(429, (ask(got).exceptionOrNull() as ApiException).status)
        }
    }

    @Test
    fun eventStream() {
        val heard = ArrayList<Pair<String?, String>>()
        read(Buffer().writeUtf8("event: ready\ndata: \n\nid: 4\ndata: {\"a\":1}\n\n:x\n\ndata: half")) { n, d -> heard.add(n to d) }
        assertEquals(listOf("ready" to "", null to "{\"a\":1}"), heard)
    }
}
