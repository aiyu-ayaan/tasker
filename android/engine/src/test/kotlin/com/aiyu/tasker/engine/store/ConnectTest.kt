package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.net.MemoryStorage
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import mockwebserver3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Headers.Companion.headersOf
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

class ConnectTest {
    @Test
    fun `an account elsewhere is connected with the secret it began with, once`() {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        val brought = CopyOnWriteArrayList<JsonObject>()
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
                "/api/oauth/exchange" -> MockResponse(200, body = "{}").also { brought += Json.parseToJsonElement(request.body!!.utf8()).jsonObject }
                "/api/connections" -> MockResponse(200, body = """{"connected":[{"provider":"github","email":"a@example.com","picture":true}],"available":["github"],"password":true}""")
                else -> MockResponse(401, body = "{}")
            }
        }
        server.start()
        val scope = CoroutineScope(SupervisorJob() + thread)
        try {
            val storage = MemoryStorage().apply { put("server", server.url("/").toString()) }
            runBlocking(thread) {
                val t = Tasker(storage, scope, OkHttpClient())
                t.start()
                assertTrue("a code nobody asked for", t.openLink("web+tasker:oauth?code=foreign"))
                val url = t.connectUrl("github").toHttpUrl()
                assertEquals("/api/oauth/github", url.encodedPath)
                assertEquals("web+tasker:oauth", url.queryParameter("app"))

                assertTrue(t.openLink("web+tasker:oauth?code=abc"))
                val state = withTimeout(5_000) { t.state.first { it.connections != null } }
                assertEquals("github", state.connections!!.connected.single().provider)
                t.openLink("web+tasker:oauth?code=abc")
                assertEquals(1, brought.size)
                val sent = brought.single()
                assertEquals("abc", sent.getValue("code").jsonPrimitive.content)
                assertTrue(sent.getValue("link").jsonPrimitive.boolean)
                val hash = MessageDigest.getInstance("SHA-256").digest(sent.getValue("verifier").jsonPrimitive.content.toByteArray())
                assertEquals(url.queryParameter("challenge"), Base64.getUrlEncoder().withoutPadding().encodeToString(hash))
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }

    @Test
    fun `signing in elsewhere asks whose it is, and only the server it began at gets the code`() {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        val brought = CopyOnWriteArrayList<JsonObject>()
        val refuse = java.util.concurrent.atomic.AtomicBoolean(true)
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
                "/api/signup" -> {
                    val asked = "tasker_oauth_pending=who" in request.headers["Cookie"].orEmpty()
                    MockResponse(200, body = """{"open":true,"setup":false,"providers":["google"],"pending":${if (asked) """{"provider":"google","email":"g@example.com","taken":false}""" else "null"}}""")
                }
                "/api/oauth/exchange" -> {
                    brought += Json.parseToJsonElement(request.body!!.utf8()).jsonObject
                    if (refuse.get()) MockResponse(400, body = """{"error":"No"}""")
                    else MockResponse(200, headersOf("Set-Cookie", "tasker_oauth_pending=who; Path=/api; Max-Age=600; HttpOnly"), """{"account":null}""")
                }
                "/api/oauth/cancel" -> MockResponse(200, body = "{}")
                else -> MockResponse(401, body = "{}")
            }
        }
        server.start()
        val scope = CoroutineScope(SupervisorJob() + thread)
        try {
            val storage = MemoryStorage().apply { put("server", server.url("/").toString()) }
            runBlocking(thread) {
                val t = Tasker(storage, scope, OkHttpClient())
                suspend fun page(such: (Phase.SignedOut) -> Boolean) = withTimeout(5_000) { t.state.first { s -> (s.phase as? Phase.SignedOut)?.let(such) == true }.phase as Phase.SignedOut }
                t.start()
                assertEquals(listOf("google"), page { true }.providers)

                t.signInUrl("google")
                t.openLink("web+tasker:oauth?code=forged")
                assertEquals("No", page { it.failed != null }.failed)
                refuse.set(false)

                // Began at another server.
                t.signInUrl("google")
                storage.put("oauth", storage.get("oauth")!!.substringBeforeLast(' ') + " https://evil.example/")
                t.openLink("web+tasker:oauth?code=abc")
                delay(200)
                assertEquals(1, brought.size)

                t.signInUrl("google")
                t.openLink("web+tasker:oauth?code=abc")
                assertEquals("g@example.com", page { it.pending != null }.pending!!.email)
                assertNull("not to be connected to anybody", brought.last()["link"])
                t.cancelPending()
                assertNull((t.state.value.phase as Phase.SignedOut).pending)
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }
}
