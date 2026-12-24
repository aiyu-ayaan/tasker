package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.net.MemoryStorage
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import mockwebserver3.*
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class OutboxTest {
    private class Fake(val t: Tasker, val asked: List<String>) {
        /** Without a wait in between: nothing has reached the server yet. */
        val trash get() = t.state.value.trash!!.entries.map { it.id }
        val tasks get() = t.state.value.ws!!.tasks.map { it.id }.sorted()
        val notice get() = t.state.value.notice?.text
        suspend fun until(what: String, ok: () -> Boolean) = try { withTimeout(10_000) { while (!ok()) delay(5) } } catch (_: TimeoutCancellationException) { fail("$what: $trash $tasks $notice $asked") }
    }

    /** A server that takes [slow] ms for each answer and refuses to touch `keep`. */
    private fun with(slow: Long = 150, cut: () -> Boolean = { false }, test: suspend Fake.() -> Unit) {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        val server = MockWebServer()
        val asked = CopyOnWriteArrayList<String>()
        val trash = CopyOnWriteArrayList(listOf("x3", "x2", "x1", "keep"))
        val tasks = CopyOnWriteArrayList(listOf("t", "kid", "other"))
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath
                val body = request.body?.utf8().orEmpty()
                fun ok(body: String) = MockResponse.Builder().body(body).headersDelay(slow, TimeUnit.MILLISECONDS).build()
                if (request.method != "GET") {
                    if (cut()) return MockResponse.Builder().onRequestStart(SocketEffect.ShutdownConnection).build()
                    asked += "${request.method} $path $body".trim()
                }
                return when {
                    path == "/api/me" -> MockResponse(200, body = """{"account":{"id":"u","email":"a@b.c"}}""")
                    path == "/api/settings" -> MockResponse(200, body = "{}")
                    path == "/api/trash" -> MockResponse(200, body = trash.joinToString(",", """{"days":30,"entries":[""", "]}") { """{"id":"$it","kind":"task","title":"T $it","deletedAt":"2026-12-2${"keep x1 x2 x3".split(" ").indexOf(it)}"}""" })
                    path == "/api/bootstrap" -> { asked += "load"; MockResponse(200, body = tasks.joinToString(",", """{"projects":[{"id":"p"}],"tasks":[""", "]}") { """{"id":"$it","projectId":"p","title":"$it"${if (it == "kid") ""","parentId":"t"""" else ""}}""" }) }
                    path == "/api/trash/purge" && "keep" in body -> MockResponse.Builder().code(400).body("""{"error":"Not this one"}""").headersDelay(slow, TimeUnit.MILLISECONDS).build()
                    path == "/api/trash/purge" -> {
                        val ids = Json.parseToJsonElement(body).jsonObject["ids"]!!.jsonArray.map { it.jsonPrimitive.content }
                        trash.removeAll(ids)
                        ok("""{"count":1,"images":0,"undo":[{"op":"unpurge","rows":["${ids.joinToString()}"]}]}""")
                    }
                    path == "/api/steps" && "\"op\":\"trash\"" in body -> { tasks.removeAll(listOf("t", "kid")); ok("""{"count":1,"undo":[{"op":"untrash","trashId":"new"}]}""") }
                    path == "/api/steps" -> {
                        if ("unpurge" in body) trash.add(0, body.substringAfter("[\"").substringBefore("\"")) else tasks.addAll(listOf("t", "kid"))
                        ok("""{"count":1,"undo":[]}""")
                    }
                    else -> MockResponse(404, body = "{}")
                }
            }
        }
        server.start()
        val scope = CoroutineScope(SupervisorJob() + thread)
        try {
            val storage = MemoryStorage().apply { put("server", server.url("/").toString()); put("view", "Trash") }
            runBlocking(thread) {
                val t = Tasker(storage, scope, OkHttpClient())
                t.start()
                withTimeout(10_000) { while (t.state.value.trash == null) delay(5) }
                asked.clear()
                Fake(t, asked).test()
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }

    @Test
    fun `several deleted in a row go at once, in order, and everything is loaded once at most`() = with {
        t.purgeTrash(listOf("x1")); t.purgeTrash(listOf("x2")); t.purgeTrash(listOf("x3"))
        assertEquals(listOf("keep"), trash)
        assertTrue("undo is there at once", t.state.value.canUndo && t.state.value.notice!!.undo)
        until("all sent") { asked.size == 3 }
        delay(400)
        assertEquals(listOf("x1", "x2", "x3"), asked.map { it.substringAfter("[\"").substringBefore("\"") })
        assertEquals(listOf("keep"), trash)
    }

    @Test
    fun `undo before it was sent takes it out, undo afterwards brings it back at once`() = with {
        t.purgeTrash(listOf("x1")); t.purgeTrash(listOf("x2"))
        t.undo()
        assertEquals(listOf("x3", "x2", "keep"), trash)
        until("the first is on its way") { asked.size == 1 }
        t.undo()
        assertEquals(listOf("x3", "x2", "x1", "keep"), trash)
        until("taken back there") { asked.size == 2 }
        assertTrue(asked[1], asked[1].startsWith("POST /api/steps"))
        delay(400)
        assertEquals(setOf("x3", "x2", "x1", "keep"), trash.toSet())
    }

    @Test
    fun `what the server refuses comes back with a message, the rest is done`() = with {
        t.purgeTrash(listOf("keep")); t.purgeTrash(listOf("x1"))
        assertEquals(listOf("x3", "x2"), trash)
        until("back") { notice == Notice.Text.TakenBack }
        assertEquals(listOf("T keep", "Not this one"), t.state.value.notice!!.args)
        assertEquals(listOf("x3", "x2", "keep"), trash)
        until("the other one") { asked.count { it != "load" } == 2 }
        t.undo()
        assertEquals("only the one that was done can be undone", listOf("x3", "x2", "x1", "keep"), trash)
    }

    @Test
    fun `a task goes with its subtasks and comes back with them`() = with {
        t.trash("task", "t")
        assertEquals(listOf("other"), tasks)
        t.undo()
        assertEquals(listOf("kid", "other", "t"), tasks)
        assertTrue("nothing was sent", asked.isEmpty())
        t.trash("task", "t")
        until("loaded afterwards") { asked.count { it == "load" } == 1 }
        delay(100)
        assertEquals(listOf("other"), tasks)
        t.undo()
        assertEquals(listOf("kid", "other", "t"), tasks)
        until("loaded again") { asked.count { it == "load" } == 2 }
        delay(100)
        assertEquals(listOf("kid", "other", "t"), tasks)
    }

    @Test
    fun `without a connection it waits and is sent later`() {
        var cut = true
        with(cut = { cut }) {
            t.purgeTrash(listOf("x1"))
            until("said") { notice == Notice.Text.Waiting }
            assertTrue(t.state.value.notice!!.undo)
            assertEquals(listOf("x3", "x2", "keep"), trash)
            cut = false
            t.hurry()
            until("sent") { asked.size == 1 }
            delay(300)
            assertEquals(listOf("x3", "x2", "keep"), trash)
        }
    }
}
