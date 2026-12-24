package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.logic.mergeText
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import mockwebserver3.*
import okhttp3.OkHttpClient
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

class ClashTest {
    private fun task(id: String, title: String = id, version: Int = 1, milestoneId: String? = null, prio: Int = 0) =
        Task(id, ref = 1, version = version, projectId = "p", title = title, milestoneId = milestoneId, prio = prio)
    private fun boot(vararg tasks: Task) = Bootstrap(projects = listOf(Project("p")), milestones = listOf(Milestone("m", projectId = "p"), Milestone("n", projectId = "p")), tasks = tasks.toList())
    private fun step(id: String, to: String) = obj("op" to "move", "id" to id, "version" to 1, "target" to obj("milestoneId" to to))
    private val before = boot(task("a"), task("b"))

    @Test
    fun `only the field both changed is asked about, the others go on`() {
        val mine = editOf(before, "task", "a", obj("title" to "mine", "prio" to 2, "tags" to listOf("x")))
        val there = boot(task("a", "theirs", 2), task("b"))
        val sorted = sortOut(there, listOf(mine), "a", emptyList())
        val c = sorted.clashes.single()
        assertEquals(obj("title" to "mine") to obj("title" to "theirs"), c.mine to c.theirs)
        assertEquals(listOf("theirs", "title", null), listOf(c.title, c.text, c.both))
        assertEquals(setOf("prio", "tags"), (sorted.rest.single() as Work.Edit).changes.keys)
        assertEquals(emptyList<Work>(), answered(there, c, Answer.Theirs))
        for ((answer, title) in listOf(Answer.Mine to "mine", Answer.New("new") to "new")) {
            val e = answered(there, c, answer).single() as Work.Edit
            assertEquals(obj("title" to title) to obj("title" to "theirs"), e.changes to e.was)
        }
        // Changed once more while the question was open: it was not that what the person has seen.
        val later = boot(task("a", "again", 3))
        assertThrows(ApiException::class.java) { (answered(later, c, Answer.Mine).single() as Work.Edit).let { rebase(KINDS.getValue("task").fields(later.tasks[0]), it.was, it.changes) } }
    }

    @Test
    fun `several moved, one of them elsewhere there`() {
        val work = placeOf(before, listOf("a", "b"), obj("milestoneId" to "m"))
        val there = boot(task("a", milestoneId = "n", version = 2), task("b"))
        val sorted = sortOut(there, listOf(work), "a", emptyList())
        assertEquals(listOf("b"), (sorted.rest.single() as Work.Place).ids)
        val c = sorted.clashes.single()
        assertEquals(obj("milestoneId" to "m") to obj("milestoneId" to "n"), c.mine to c.theirs)
        val again = answered(there, c, Answer.Mine).single() as Work.Place
        assertEquals("m", draw(there, again).tasks.first { it.id == "a" }.milestoneId)
        assertEquals("n", again.seen.single()!!["milestoneId"]!!.jsonPrimitive.content)
        val steps = stepsOf(before, listOf(step("a", "m"), step("b", "m")))
        assertEquals("a", sortOut(there, listOf(steps), "a", emptyList()).clashes.single().id)
    }

    @Test
    fun `deleted there is asked with what brings it back`() {
        val there = boot(task("b"))
        val trash = listOf(TrashEntry("x1", "task", "above", holds = listOf("up", "a")))
        val edit = editOf(before, "task", "a", obj("desc" to "long"))
        val c = sortOut(there, listOf(edit), "a", trash).clashes.single()
        assertTrue(c.gone)
        assertEquals("x1" to obj("desc" to "long"), c.trashId to c.mine)
        val back = answered(there, c, Answer.Mine)
        assertEquals("first it comes back, then it is changed", listOf(Work.Restore("x1"), edit), back)
        assertEquals("refused again it is the same question", c.works, sortOut(there, back, "a", trash).clashes.single().works)
        assertNull("gone for good", sortOut(there, listOf(edit), "a", emptyList()).clashes.single().trashId)
        assertEquals("an older server only has the title", "x2", sortOut(there, listOf(edit), "a", listOf(TrashEntry("x2", "task", "a"))).clashes.single().trashId)
    }

    @Test
    fun `something new under what was deleted is not lost, nor what was written in it afterwards`() {
        val new = Work.Create("task", obj("id" to "t1", "projectId" to "p", "parentId" to "a", "title" to "new"))
        val there = boot(task("b"))
        val first = sortOut(there, listOf(new), "new", listOf(TrashEntry("x1", "task", "a", holds = listOf("a")))).clashes.single()
        assertEquals("a" to "x1", first.id to first.trashId)
        val then = sortOut(there, listOf(editOf(draw(before, new), "task", "t1", obj("desc" to "text"))), "new", emptyList()).clashes.single()
        val one = listOf(first).with(then).single()
        assertEquals(2, one.works.size)
        assertEquals("x1", one.trashId)
        assertEquals("text", one.mineOf("desc"))
    }

    @Test
    fun `twice the same field is one question with the last version`() {
        val there = boot(task("a", "theirs", 2))
        val one = editOf(before, "task", "a", obj("title" to "one"))
        val two = editOf(draw(before, one), "task", "a", obj("title" to "two"))
        val c = listOf(one, two).fold(emptyList<Clash>()) { all, w -> sortOut(there, listOf(w), "a", emptyList()).clashes.fold(all, List<Clash>::with) }.single()
        assertEquals("two", c.mineOf("title"))
        val works = answered(there, c, Answer.Mine)
        assertEquals("two", works.fold(there, ::draw).tasks[0].title)
        assertEquals("one", (works[1] as Work.Edit).was["title"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a text both wrote in at the same place`() {
        val (old, ours, theirs) = listOf("one\ntwo\nthree", "one\ntwo\nMINE", "ONE\ntwo\nTHEIRS")
        val c = textClash("note", "a", "a", old, ours, theirs)
        fun text(a: Answer) = (answered(before, c, a).single() as Work.Edit).let { assertEquals(mergeText(old, ours, theirs).text, it.was["desc"]!!.jsonPrimitive.content); it.changes["desc"]!!.jsonPrimitive.content }
        assertEquals(emptyList<Work>(), answered(before, c, Answer.Mine))
        assertEquals("what does not meet is in both versions", "ONE\ntwo\nMINE" to "ONE\ntwo\nTHEIRS", c.mineOf("desc") to text(Answer.Theirs))
        assertEquals("a second one is a question of its own", 2, listOf(c).with(c).size)
        assertTrue("THEIRS" in text(Answer.Both) && "MINE" in text(Answer.Both))
        assertEquals("new", text(Answer.New("new")))
        assertFalse("what does not meet needs no answer", mergeText("one\ntwo", "one!\ntwo", "one\ntwo!").lost)
    }

    @Test
    fun `a question can be stored and read again`() {
        val c = sortOut(boot(task("a", "theirs", 2)), listOf(editOf(before, "task", "a", obj("title" to "mine"))), "a", emptyList()).clashes.single()
        assertEquals(c, json.decodeFromString(Clash.serializer(), json.encodeToString(Clash.serializer(), c)))
    }

    /** A small server with one task and one in the trash or not. */
    private fun with(gone: Boolean, test: suspend Tasker.(sent: List<String>, until: suspend (String, (TaskerState) -> Boolean) -> Unit) -> Unit) {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        val server = MockWebServer()
        val sent = CopyOnWriteArrayList<String>()
        var theirs = false
        var away = false
        var title = "old"
        var version = 1
        server.dispatcher = object : Dispatcher() {
            fun t() = """{"id":"t","projectId":"p","title":"$title","version":$version}"""
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath
                if (request.method != "GET") {
                    sent += "${request.method} $path ${request.body?.utf8()}"
                    // Somebody else was faster.
                    if (!theirs) { theirs = true; if (gone) away = true else { title = "theirs"; version = 2 } }
                }
                fun ok(body: String) = MockResponse(200, body = body)
                return when {
                    path == "/api/me" -> ok("""{"account":{"id":"u","email":"a@b.c"}}""")
                    path == "/api/settings" -> ok("{}")
                    path == "/api/trash" -> ok("""{"entries":[${if (away) """{"id":"x","kind":"task","title":"old","holds":["t"]}""" else ""}]}""")
                    path == "/api/trash/x/restore" -> { away = false; ok("""{"id":"t","kind":"task"}""") }
                    path == "/api/bootstrap" -> ok("""{"projects":[{"id":"p"}],"tasks":[${if (away) "" else t()}]}""")
                    request.method == "PATCH" && away -> MockResponse(404, body = """{"error":"Not found"}""")
                    request.method == "PATCH" -> {
                        val body = Json.parseToJsonElement(request.body!!.utf8()).jsonObject
                        if (body["version"]!!.jsonPrimitive.int != version) MockResponse(409, body = """{"error":"stale","current":${t()}}""")
                        else { version++; body["changes"]!!.jsonObject["title"]?.let { title = it.jsonPrimitive.content }; ok(t()) }
                    }
                    else -> MockResponse(404, body = "{}")
                }
            }
        }
        server.start()
        val scope = CoroutineScope(SupervisorJob() + thread)
        try {
            runBlocking(thread) {
                val t = Tasker(MemoryStorage().apply { put("server", server.url("/").toString()) }, scope, OkHttpClient())
                val until: suspend (String, (TaskerState) -> Boolean) -> Unit = { what, ok ->
                    withTimeoutOrNull(10_000) { while (!ok(t.state.value)) delay(5) } ?: fail("$what: ${t.state.value.clashes} ${t.state.value.notice} $sent")
                }
                t.start()
                until("there") { it.boot != null }
                t.test(sent, until)
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }
    private val TaskerState.title get() = boot?.tasks?.firstOrNull()?.title

    @Test
    fun `renamed on both sides, asked, put off, mine kept, undone`() = with(gone = false) { _, until ->
        patch("task", "t", obj("title" to "mine"))
        until("asked") { it.clashes.size == 1 && it.title == "theirs" }
        clashesLater(true)
        assertEquals("put off is not lost", "mine", state.value.clashes.single().mineOf("title"))
        answer(state.value.clashes.single(), Answer.Mine)
        assertEquals("at once", "mine", state.value.title)
        assertTrue(state.value.clashes.isEmpty())
        delay(300)
        assertEquals("mine", state.value.title)
        undo()
        until("theirs again") { it.title == "theirs" }
    }

    @Test
    fun `theirs kept, and undo asks once more`() = with(gone = false) { sent, until ->
        patch("task", "t", obj("title" to "mine"))
        until("asked") { it.clashes.size == 1 }
        val before = sent.size
        answer(state.value.clashes.single(), Answer.Theirs)
        delay(200)
        assertEquals("nothing is sent", before, sent.size)
        undo()
        until("asked again") { it.clashes.singleOrNull()?.mineOf("title") == "mine" }
    }

    @Test
    fun `deleted there, brought back with the change`() = with(gone = true) { sent, until ->
        patch("task", "t", obj("title" to "mine"))
        until("asked") { it.clashes.singleOrNull()?.trashId == "x" }
        saveText("task", "t", "", "still written")
        until("a text that was open belongs to it") { it.clashes.singleOrNull()?.mineOf("desc") == "still written" }
        answer(state.value.clashes.single(), Answer.Mine)
        until("back") { it.title == "mine" }
        until("the text, too") { sent.any { "PATCH" in it && "still written" in it && "\"version\":2" in it } }
        assertEquals(1, sent.count { "/restore" in it })
        delay(300)
        assertTrue("no further question", state.value.clashes.isEmpty() && state.value.title == "mine")
    }
}
