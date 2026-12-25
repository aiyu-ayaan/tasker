package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.MemoryStorage
import kotlinx.coroutines.*
import mockwebserver3.*
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executors

class AgentsTest {
    @Test
    fun `nothing stays nothing, anything includes reading, and the nearest entry above counts`() {
        assertEquals(emptyList<String>(), tidyCaps(emptyList()))
        assertEquals(listOf("read", "delete"), tidyCaps(listOf("delete", "nonsense")))
        assertEquals("write", presetOf(listOf("edit", "read", "create")))
        assertNull(presetOf(listOf("read", "edit")))

        val projects = listOf(Project("a"), Project("b", parentId = "a"), Project("c", parentId = "b"))
        val of = AgentConnection("t", grants = mapOf("a" to CAPS, "b" to emptyList()))
        val all = AgentSettings(default = listOf("read"))
        assertEquals(emptyList<String>(), all.inherited(projects, of, "c"))
        assertEquals(CAPS, all.inherited(projects, of, "b"))
        assertEquals(listOf("read"), all.inherited(projects, of, "a"))
        assertEquals(emptyList<String>(), all.inherited(projects, of.copy(access = emptyList()), "a"))
    }

    @Test
    fun `requests are answered as the server expects it, and an older server shows nothing of it`() {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        val sent = java.util.Collections.synchronizedList(mutableListOf<String>())
        var known = true
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (!known || !request.url.encodedPath.startsWith("/api/agents")) return MockResponse(404, body = "{}")
                if (request.method != "GET") sent += "${request.method} ${request.url.encodedPath} ${request.body?.utf8()}"
                return MockResponse(200, body = """{"default":[],"connections":[{"id":"t","name":"Claude","hint":"tsk_","createdAt":"","lastUsedAt":null,"access":null,"mayCreateProjects":false,"grants":{"p":["read"]}}],"requests":[{"id":"q","tokenId":"t","project":"Shop","caps":["read"],"createProjects":false,"reason":"x","state":"pending","createdAt":"","decidedAt":null},{"id":"r","tokenId":"t","project":"","caps":[],"createProjects":true,"reason":"x","state":"denied","createdAt":"","decidedAt":""}]}""")
            }
        }
        server.start()
        val scope = CoroutineScope(SupervisorJob() + thread)
        try {
            runBlocking(thread) {
                val t = Tasker(MemoryStorage().apply { put("server", server.url("/").toString()) }, scope, OkHttpClient())
                t.start()
                t.loadAgents()
                assertEquals("q", t.state.value.agents!!.pending.single().id)
                assertEquals(Notice.Text.AgentAsks to listOf<Any>("Claude"), t.state.value.notice?.let { it.text to it.args })
                t.approveAgent("q", "p", listOf("read"))
                t.approveAgent("q", null, emptyList())
                t.setAgentGrant("t", "p", null)
                t.setAgentAccess("t", null)
                assertEquals(
                    listOf(
                        """POST /api/agents/requests/q {"approve":true,"projectId":"p","caps":["read"]}""",
                        """POST /api/agents/requests/q {"approve":true}""",
                        """PATCH /api/agents/t {"grants":{"p":null}}""",
                        """PATCH /api/agents/t {"access":null}""",
                    ),
                    sent,
                )
                known = false
                t.loadAgents()
                assertNull(t.state.value.agents)
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }
}
