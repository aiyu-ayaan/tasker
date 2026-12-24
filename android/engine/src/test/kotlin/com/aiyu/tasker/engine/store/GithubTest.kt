package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.net.MemoryStorage
import kotlinx.coroutines.*
import mockwebserver3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executors

class GithubTest {
    @Test
    fun `background work only while somebody is signed in and something is sent by itself`() {
        fun github(mode: String, on: Boolean = true) = Github(on, syncs = listOf(GithubSync("p", "a/b", send = GithubWhen(mode))))
        val open = TaskerState(Phase.Open("s"), account = Account("u", "a@b.c"), github = github("time"))
        assertEquals(true, open.dueWanted)
        assertEquals(true, open.copy(github = github("changes")).dueWanted)
        assertEquals(false, open.copy(github = github("manual")).dueWanted)
        assertEquals(false, open.copy(github = github("time", on = false)).dueWanted)
        assertEquals(false, open.copy(github = Github(true)).dueWanted)
        assertEquals(false, open.copy(account = null).dueWanted)
        assertEquals(false, open.copy(signedOut = true).dueWanted)
        assertEquals(false, open.copy(phase = Phase.SignedOut("s", false, "")).dueWanted)
        assertEquals(false, TaskerState(Phase.NoServer).dueWanted)
        assertNull("still loading", open.copy(github = null).dueWanted)
        assertNull("no network at the start", TaskerState(Phase.Unreachable("s", "")).dueWanted)
    }

    @Test
    fun `the right to write is asked for, and questions of the server are told apart`() {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        var due = 200
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.method + " " + request.url.encodedPath) {
                "GET /api/github/projects/p/key" -> MockResponse(200, body = """{"on":true,"account":{"login":"anna"},"syncs":[{"projectId":"p","repo":"anna/g","private":true,"encrypted":true,"at":null,"error":null,"running":true}],"restore":null,"key":"ABCD-EFGH"}""")
                "POST /api/github/due" -> MockResponse(due, body = """{"on":true,"account":{"login":"anna"},"syncs":[{"projectId":"p","repo":"anna/g","when":{"mode":"manual"},"changes":3,"changedThere":true,"turning":"key","next":null,"waitUntil":null}],"restore":null}""")
                "PUT /api/github/projects/p" -> MockResponse(409, body = """{"error":"Write over it?","ask":"replace"}""")
                "POST /api/github/restore" -> MockResponse(400, body = """{"error":"Connect again.","reconnect":true}""")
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
                val url = t.githubConnectUrl().toHttpUrl()
                assertEquals("/api/oauth/github", url.encodedPath)
                assertEquals("1", url.queryParameter("repo"))
                assertEquals("web+tasker:oauth", url.queryParameter("app"))
                assertNotNull(url.queryParameter("challenge"))

                assertEquals("ABCD-EFGH", t.githubKey("p"))
                val kept = t.state.value.github!!
                assertNull("the key is not kept", kept.key)
                assertEquals("anna", kept.account!!.login)
                assertTrue(kept.syncs.single().running)

                val asks = runCatching { t.githubKeep("p", "g", true, false) }.exceptionOrNull() as ApiException
                assertEquals("replace", asks.ask)
                assertFalse(asks.reconnect)
                val gone = runCatching { t.githubRestore("anna/g", null, false) }.exceptionOrNull() as ApiException
                assertTrue(gone.reconnect)
                assertNull(gone.ask)

                assertTrue(t.githubDue())
                val sync = t.state.value.github!!.syncs.single()
                assertEquals("manual" to 3, sync.send.mode to sync.changes)
                assertTrue(sync.changedThere)
                assertEquals("key", sync.turning)
                for ((status, over) in listOf(401 to true, 404 to true, 503 to false)) {
                    due = status
                    assertEquals("$status", over, t.githubDue())
                }

                // An older server: nothing of the feature.
                t.loadGithub()
                assertNull(t.state.value.github)
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }
}
