package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.net.MemoryStorage
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import mockwebserver3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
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
}
