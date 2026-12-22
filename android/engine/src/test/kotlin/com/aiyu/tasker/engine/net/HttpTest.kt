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

class MemoryStorage : Storage {
    val map = java.util.concurrent.ConcurrentHashMap<String, String>()
    override fun get(key: String): String? = map[key]
    override fun put(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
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
    fun eventStream() {
        val heard = ArrayList<Pair<String?, String>>()
        read(Buffer().writeUtf8("event: ready\ndata: \n\nid: 4\ndata: {\"a\":1}\n\n:x\n\ndata: half")) { n, d -> heard.add(n to d) }
        assertEquals(listOf("ready" to "", null to "{\"a\":1}"), heard)
    }
}
