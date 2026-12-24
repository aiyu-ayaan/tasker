package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.net.MemoryStorage
import kotlinx.coroutines.*
import mockwebserver3.*
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executors

class BackTest {
    private var boot = """{"projects":[{"id":"p"},{"id":"q"}],"notes":[{"id":"a","projectId":"p"},{"id":"b","projectId":"p"},{"id":"c","projectId":"q"}],"tasks":[{"id":"t","projectId":"p"},{"id":"u","projectId":"p"}]}"""

    private fun opened(test: suspend (Tasker) -> Unit) {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
                "/api/me" -> MockResponse(200, body = """{"account":{"id":"u","email":"a@b.c"}}""")
                "/api/bootstrap" -> MockResponse(200, body = boot)
                "/api/settings" -> MockResponse(200, body = "{}")
                else -> MockResponse(404, body = "{}")
            }
        }
        server.start()
        val scope = CoroutineScope(SupervisorJob() + thread)
        try {
            val storage = MemoryStorage().apply { put("server", server.url("/").toString()) }
            runBlocking(thread) {
                val t = Tasker(storage, scope, OkHttpClient())
                t.start()
                withTimeout(10_000) { while (t.state.value.boot == null) delay(10) }
                assertNull(t.state.value.error)
                test(t)
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }

    @Test
    fun `back goes through the pages one came by, one at a time`() = opened { t ->
        fun at() = t.state.value.let { it.view to it.note }
        t.openNote("a"); t.reveal("b"); t.reveal("c")
        assertEquals("another project", "c", t.state.value.note)
        assertTrue(t.back()); assertEquals(View.Notes to "b", at())
        assertTrue(t.back()); assertEquals(View.Notes to "a", at())
        assertTrue(t.back()); assertEquals(View.Notes to null, at())
        assertEquals(TaskerState.ALL, t.state.value.scope)
        assertFalse(t.back())
    }

    @Test
    fun `from a task to a page and back, and to its subtask`() = opened { t ->
        t.setView(View.Plan)
        t.select("t"); t.step { t.select("u") }; t.reveal("a")
        assertTrue(t.back()); assertEquals("u", t.state.value.selected)
        assertTrue(t.back()); assertEquals("t", t.state.value.selected)
        assertFalse("chosen from the list: closing it is all that is left", t.back())
    }

    @Test
    fun `the same page twice is one step, and a new beginning forgets the way`() = opened { t ->
        t.openNote("a"); t.reveal("a"); t.reveal("b")
        assertEquals(2, t.state.value.trail.size)
        t.setView(View.Plan)
        assertFalse(t.back())
        t.select("t"); t.reveal("a"); t.select("u")
        assertFalse(t.back())
    }

    @Test
    fun `where nothing stands beside, a page takes the task's place and back returns to it`() = opened { t ->
        t.sideBySide = false
        t.select("t"); t.reveal("a")
        assertNull("the task would lie over the page", t.state.value.selected)
        assertEquals("t", t.peek()?.selected)
        assertTrue(t.back()); assertEquals("t", t.state.value.selected)
        assertNull(t.state.value.note)
    }

    @Test
    fun `a page deleted since is passed over`() = opened { t ->
        t.openNote("a"); t.reveal("b"); t.reveal("c")
        boot = boot.replace(""",{"id":"b","projectId":"p"}""", "")
        t.reload()
        withTimeout(10_000) { while (t.state.value.boot?.notes?.size != 2) delay(10) }
        assertTrue(t.back()); assertEquals("a", t.state.value.note)
    }
}
