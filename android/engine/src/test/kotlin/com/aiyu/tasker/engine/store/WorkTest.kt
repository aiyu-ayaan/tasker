package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.*
import mockwebserver3.*
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test

/** What `src/client/work.test.ts` holds against the server, as far as it needs none; the rest is in [ServerTest]. */
class WorkTest {
    private fun task(id: String, order: Int = 0, groupId: String? = null, title: String = id, version: Int = 1) =
        Task(id, ref = 1, version = version, projectId = "p", title = title, order = order.toDouble(), groupId = groupId, playOrder = 2.0, upNext = true)
    private val boot = Bootstrap(projects = listOf(Project("p")), tasks = listOf(task("a", 0, "g"), task("b", 1, "g"), task("c", 4)))
    private fun Bootstrap.get(id: String) = tasks.first { it.id == id }
    private fun Bootstrap.order(groupId: String?) = tasks.filter { it.groupId == groupId && it.parentId == null }.sortedBy { it.order }.map { it.id }
    private fun make(kind: String, vararg input: Pair<String, Any?>) = Work.Create(kind, JsonObject(obj(*input) + ("id" to JsonPrimitive(ownId(kind)))))

    @Test
    fun `a new thing stands last, has no number and is drawn only once`() {
        val w = make("task", "projectId" to "p", "title" to "new", "groupId" to "g")
        val next = draw(boot, w)
        next.get(w.id).let { assertEquals(listOf(0, 0, 2.0, "g"), listOf(it.version, it.ref, it.order, it.groupId)) }
        assertEquals(next, draw(next, w))
        val kid = make("task", "projectId" to "p", "parentId" to w.id, "groupId" to "g")
        assertNull("below a task there is no group", draw(next, kid).get(kid.id).groupId)
        val project = make("project", "name" to "Garden", "parentId" to null)
        assertEquals("owner", draw(boot, project).access[project.id]?.role)
        for (kind in listOf("milestone", "release", "stage", "heading", "group", "mark", "pillar", "term", "catalog", "note")) {
            val x = make(kind, "projectId" to "p", "releaseId" to "r")
            assertEquals(kind, 0, KINDS.getValue(kind).find(draw(boot, x), x.id)?.version)
        }
    }

    @Test
    fun `getting to work and finishing bring along what the server does`() {
        val busy = draw(boot, editOf(boot, "task", "a", obj("status" to "progress"))).get("a")
        assertEquals(listOf(3.0, false, null), listOf(busy.playOrder, busy.upNext, busy.doneAt))
        assertNotNull(draw(boot, editOf(boot, "task", "a", obj("status" to "done"))).get("a").doneAt)
    }

    @Test
    fun `several go to one place side by side, and never into themselves`() {
        val w = placeOf(boot, listOf("c", "a"), obj("groupId" to "g", "index" to 1))
        val next = draw(boot, w)
        assertEquals(listOf("b", "c", "a"), next.order("g"))
        assertEquals(next, draw(next, w))
        val under = draw(boot, stepsOf(boot, listOf(obj("op" to "move", "id" to "b", "version" to 1, "target" to obj("parentId" to "a")))))
        assertEquals("a", under.get("b").parentId)
        assertSame(under, draw(under, placeOf(under, listOf("a"), obj("parentId" to "b"))))
    }

    @Test
    fun `one's own change goes on top of what others did`() {
        fun fields(vararg x: Pair<String, Any?>) = obj(*x)
        assertEquals(fields("a" to 2, "order" to 3), rebase(fields("a" to 1, "order" to 2), fields("a" to 1, "order" to 5), fields("a" to 2, "order" to 3)).changes)
        val mine = rebase(
            fields("desc" to "ONE\ntwo\nthree", "tags" to listOf("x", "y", "w"), "prio" to 0),
            fields("desc" to "one\ntwo\nthree", "tags" to listOf("x", "y"), "prio" to 0),
            fields("desc" to "one\ntwo\nthree!", "tags" to listOf("y", "z"), "prio" to 2),
        )
        assertEquals(fields("desc" to "ONE\ntwo\nthree!", "tags" to listOf("y", "w", "z"), "prio" to 2), mine.changes)
        assertFalse(mine.lost)
        val e = assertThrows(ApiException::class.java) { rebase(fields("title" to "theirs"), fields("title" to "a"), fields("title" to "mine")) }
        assertEquals(409, e.status)
    }

    @Test
    fun `it can be stored and read again`() {
        val works = listOf(
            make("task", "projectId" to "p"), editOf(boot, "task", "a", obj("prio" to 1)),
            stepsOf(boot, listOf(obj("op" to "trash", "kind" to "task", "id" to "a"))), placeOf(boot, listOf("a"), obj("parentId" to "b")), Work.Purge,
            Work.Restore("x"), Work.Empty(listOf("x", "y")),
        )
        val type = ListSerializer(Work.serializer())
        assertEquals(works, json.decodeFromString(type, json.encodeToString(type, works)))
    }

    /** Undo sends steps with what the change left behind: what somebody else has touched since stays. */
    @Test
    fun `taking back is refused where somebody changed it since, and follows the version otherwise`() {
        val left = draw(boot, editOf(boot, "task", "a", obj("title" to "mine")))
        val back = stepsOf(left, listOf(obj("op" to "patch", "kind" to "task", "id" to "a", "version" to 2, "changes" to obj("title" to "a"))))
        val server = MockWebServer()
        server.enqueue(MockResponse(200, body = """{"undo":[]}"""))
        server.start()
        try {
            val net = Http(OkHttpClient(), "me").apply { this.server = server.url("/") }
            val theirs = left.copy(tasks = left.tasks.map { if (it.id == "a") it.copy(title = "theirs", version = 3) else it })
            val e = assertThrows(ApiException::class.java) { runBlocking { perform(listOf(back), "k".repeat(20), net, { theirs }) {} } }
            assertEquals(409, e.status)
            assertEquals("nothing was sent", 0, server.requestCount)
            val renamedElsewhere = left.copy(tasks = left.tasks.map { if (it.id == "a") it.copy(prio = 3, version = 7) else it })
            runBlocking { perform(listOf(back), "k".repeat(20), net, { renamedElsewhere }) {} }
            val asked = server.takeRequest()
            assertEquals("${"k".repeat(20)}-0", asked.headers["idempotency-key"])
            assertTrue(asked.body!!.utf8(), "\"version\":7" in asked.body!!.utf8())
        } finally {
            server.close()
        }
    }
}
