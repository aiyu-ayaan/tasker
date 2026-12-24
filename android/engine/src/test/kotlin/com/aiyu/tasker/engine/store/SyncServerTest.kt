package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.MemoryStorage
import com.aiyu.tasker.engine.text.Edits
import com.aiyu.tasker.engine.text.linesOf
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * One device without a connection, ended and started again, beside another that stays online, on a real server: at the
 * end both say the same. Skipped without `TASKER_TEST_URL`; `src/server/androidSealed.ts` runs it.
 */
class SyncServerTest {
    @get:Rule val folder = TemporaryFolder()
    private val url = System.getenv("TASKER_TEST_URL").orEmpty()
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val others = CoroutineScope(SupervisorJob() + thread)
    private var scope = CoroutineScope(SupervisorJob() + thread)
    private val storage = MemoryStorage()

    @Volatile private var online = true
    /** Of the changes: which one does not get there, and of which one the answer is lost. */
    @Volatile private var drops: (Int) -> Boolean = { false }
    @Volatile private var deaf: (Int) -> Boolean = { false }
    private val writes = AtomicInteger()
    private val net = Interceptor { chain ->
        if (!online) throw IOException("offline")
        if (chain.request().method == "GET" || chain.request().header("idempotency-key") == null) return@Interceptor chain.proceed(chain.request())
        val n = writes.incrementAndGet()
        if (drops(n)) throw IOException("dropped")
        val answer = chain.proceed(chain.request())
        if (deaf(n)) { answer.close(); throw IOException("answer lost") }
        answer
    }

    @Before fun needsServer() = assumeTrue(url.isNotEmpty())
    @After fun end() { scope.cancel(); others.cancel(); thread.close() }

    private fun test(block: suspend () -> Unit) = runBlocking(thread) { block() }
    private suspend fun Tasker.until(what: String, ms: Long = 40_000, ok: (TaskerState) -> Boolean): TaskerState = withTimeoutOrNull(ms) { while (!ok(state.value)) delay(10); state.value }
        ?: throw AssertionError("$what: ${state.value.run { "$phase waiting $waiting live $live $notice clashes $clashes" }} ${folder.root.walk().filter { it.name == "queue" }.map { it.readText() }.toList()}")

    /** Ends the app at once, and starts it on the same files. */
    private fun begun(): Tasker {
        scope.cancel()
        scope = CoroutineScope(SupervisorJob() + thread)
        return Tasker(storage, scope, OkHttpClient.Builder().addInterceptor(net).build(), files = folder.root).also { it.start() }
    }
    private suspend fun Tasker.enter(email: String = "demo@example.com") {
        signIn(email, "demo-password-1234", true)
        until("connected") { it.boot != null && it.live }
    }
    private suspend fun device(): Tasker = begun().also { it.useServer(url); it.enter(); it.until("written down") { _ -> kept("data").isNotEmpty() } }
    private suspend fun other(): Tasker = Tasker(MemoryStorage(), others, OkHttpClient()).also { it.start(); it.useServer(url); it.enter() }
    private fun kept(name: String) = folder.root.walk().filter { it.name == name }.joinToString { it.readText() }

    private fun Tasker.set(id: String, key: String, value: Any) = patch("task", id, mapOf(key to if (value is Int) JsonPrimitive(value) else JsonPrimitive("$value")))
    private fun Tasker.content(project: String) = state.value.boot!!.run {
        listOf(projects.filter { it.id == project }, tasks.filter { it.projectId == project }.sortedBy { it.id }, notes.filter { it.projectId == project }.sortedBy { it.id }.map { it.copy(updatedAt = "") }, milestones.filter { it.projectId == project })
    }
    private suspend fun assertSame(a: Tasker, project: String) {
        a.until("all sent") { it.waiting == 0 && it.live && !it.loading }
        delay(1_000)
        val b = other()
        val there = b.content(project)
        assertEquals("the device and the server say the same", there, a.content(project))
        assertTrue("no questions", a.state.value.clashes.isEmpty())
        val boot = b.state.value.boot!!
        assertEquals("nothing twice", boot.tasks.size, boot.tasks.map { it.id }.distinct().size)
        // And what the device would show without a connection.
        a.until("written down") { "\"changes\":[]" in kept("queue") }
    }

    /** A bit of everything. Answers with the project and the names of the tasks that have to be there in the end. */
    private fun work(a: Tasker, name: String): Pair<String, Map<String, String?>> {
        val p = a.addProject(name, ProjectMode.Both)
        a.addNote(p, title = "Page", desc = "Text of the page")
        val m = a.create("milestone", com.aiyu.tasker.engine.net.obj("projectId" to p, "title" to "Goal"))
        val one = a.addTask("One", Place(projectId = p))
        val kid = a.addTask("Kid", Place(parentId = one))
        for (t in listOf("Two", "Three", "Four")) a.set(one, "title", t)
        a.set(one, "status", "progress")
        val five = a.addTask("Five", Place(projectId = p))
        val six = a.addTask("Six", Place(projectId = p))
        a.move(five, Place(milestoneId = m))
        a.moveBy(six, -1)
        a.setMulti(setOf(six))
        a.bulk(Bulk.Tag("label", true))
        val away = a.addTask("Archived", Place(projectId = p))
        a.archive("task", away)
        val gone = a.addTask("Deleted", Place(projectId = p))
        a.trash("task", gone)
        val back = a.addTask("Back again", Place(projectId = p))
        a.trash("task", back)
        a.undo()
        a.set(six, "prio", 2)
        return p to mapOf("Four" to null, "Kid" to one, "Five" to null, "Six" to null, "Back again" to null).also { assertNotNull(kid) }
    }
    private fun check(a: Tasker, made: Pair<String, Map<String, String?>>) {
        val tasks = a.state.value.boot!!.tasks.filter { it.projectId == made.first }
        assertEquals(made.second, tasks.associate { it.title to it.parentId })
        assertEquals("none twice", made.second.size, tasks.size)
        assertEquals(listOf("label"), tasks.first { it.title == "Six" }.tags)
        assertEquals(2, tasks.first { it.title == "Six" }.prio)
        assertNotNull(tasks.first { it.title == "Five" }.milestoneId)
        assertEquals(SetStatus.Progress, tasks.first { it.title == "Four" }.status)
        assertEquals("Text of the page", a.state.value.boot!!.notes.single { it.projectId == made.first }.desc)
    }

    @Test
    fun `everything done offline arrives once, also after the app was ended`() = test {
        device()
        online = false
        val a = begun()
        a.until("opens") { it.boot != null }
        val made = work(a, "Offline")
        check(a, made)
        val waits = a.state.value.waiting
        assertTrue("$waits", waits >= 18)
        // What was written last must be there as well.
        a.until("written down") { "\"prio\":2" in kept("queue") }
        val b = begun()
        b.until("opens again") { it.boot != null && it.waiting == waits }
        check(b, made)
        online = true
        b.until("goes out by itself") { it.waiting == 0 && it.live }
        assertSame(b, made.first)
        check(b, made)
    }

    @Test
    fun `ended again and again in the middle of sending, with lost answers`() = test {
        device()
        online = false
        val first = begun()
        first.until("opens") { it.boot != null }
        val made = work(first, "Ended")
        first.until("written down") { "\"prio\":2" in kept("queue") }
        online = true
        // Every third answer is lost, and the app ends right then.
        var app = first
        for (round in 1..7) {
            val until = writes.get() + round % 3 + 1
            deaf = { it == until }
            app = begun()
            withTimeoutOrNull(8_000) { while (writes.get() < until) delay(1) }
        }
        deaf = { false }
        app = begun()
        assertSame(app, made.first)
        check(app, made)
    }

    @Test
    fun `a connection that comes and goes while sending`() = test {
        val a = device()
        val from = writes.get()
        drops = { it < from + 24 && it % 4 == 1 }
        deaf = { it < from + 24 && it % 4 == 3 }
        val made = work(a, "Flaky")
        for (i in 1..200) { a.hurry(); delay(30); if (a.state.value.waiting == 0) break }
        assertSame(a, made.first)
        check(a, made)
    }

    private fun LivePage.text() = state.value.doc?.let { d -> linesOf(d).joinToString("|") { it.text } }.orEmpty()
    private suspend fun LivePage.until(what: String, ok: (String) -> Boolean) { withTimeoutOrNull(20_000) { state.first { it.canWrite && ok(text()) } } ?: throw AssertionError("$what: ${text()} ${state.value.canWrite}") }
    private fun LivePage.type(line: Int, at: Int, text: String) = state.value.let { s -> assertTrue(edit(Edits.replace(s.doc!!, listOf(line), at, at, text).doc, s.remote)) }

    @Test
    fun `text written offline and text written online are both there`() = test {
        val a = device()
        val b = other()
        val p = a.addProject("Texts", ProjectMode.Both)
        val id = a.addNote(p, title = "Together", desc = "First\n\nSecond")
        val task = a.addTask("Other fields", Place(projectId = p))
        a.until("sent") { it.waiting == 0 && !it.unsent(id) }
        b.until("arrived") { s -> s.boot!!.notes.any { it.id == id } && s.ws!!.task(task) != null }
        a.joinPage(id)!!.until("open") { it.startsWith("First") }
        a.until("kept") { kept(id).isNotEmpty() && "\"title\":\"Other fields\"" in kept("data") + kept("later") }

        online = false
        val off = begun()
        off.until("opens") { it.boot != null }
        assertTrue(off.joinable(id))
        val mine = off.joinPage(id)!!
        mine.until("readable and writable offline") { it.startsWith("First") }
        mine.type(0, 5, " from A")
        mine.type(1, 6, " also A")
        off.set(task, "title", "Named by A")
        val theirs = b.joinPage(id)!!
        theirs.until("open there") { it.startsWith("First") }
        theirs.type(0, 0, "B: ")
        theirs.type(1, 0, "B: ")
        b.set(task, "prio", 1)
        withTimeout(8_000) { theirs.state.first { !it.pending } }
        off.until("kept") { kept("$id.unsent").isNotEmpty() && "Named by A" in kept("queue") && it.waiting == 2 }

        online = true
        val again = begun()
        // Without opening the page.
        again.until("sent") { it.waiting == 0 && it.live }
        theirs.until("both") { it.startsWith("B: First from A|B: Second also A") }
        again.until("stored") { s -> s.boot!!.notes.first { it.id == id }.desc.let { "from A" in it && "B: Second" in it } }
        assertSame(again, p)
        assertEquals("Named by A" to 1, again.state.value.ws!!.task(task)!!.run { title to prio })
        theirs.leave()
    }

    @Test
    fun `an ended session shows nothing, and only the same person sends what waits`() = test {
        val a = device()
        val p = a.addProject("Session", ProjectMode.Both)
        a.until("sent") { it.waiting == 0 }
        val request = Request.Builder().url("$url/api/logout").header("cookie", a.sessionFor(url).joinToString("; ") { "${it.name}=${it.value}" }).post(ByteArray(0).toRequestBody()).build()
        delay(1_300)
        online = false
        val off = begun()
        off.until("opens") { s -> s.boot?.projects?.any { it.id == p } == true }
        val task = off.addTask("Waits for me", Place(projectId = p))
        off.until("written down") { "Waits for me" in kept("queue") }
        assertEquals(200, withContext(Dispatchers.IO) { OkHttpClient().newCall(request).execute().use { it.code } })
        online = true
        off.until("sign-in page") { it.phase is Phase.SignedOut && it.boot == null }

        off.signUp("Else", "else-${System.nanoTime()}@example.com", "demo-password-1234")
        off.until("somebody else") { it.boot != null && it.live }
        assertEquals(0, off.state.value.waiting)
        assertTrue(off.state.value.boot!!.projects.none { it.id == p })
        delay(1_000)
        val b = other()
        assertNull("not sent by somebody else", b.state.value.ws!!.task(task))
        off.signOut()
        off.until("signed out") { it.phase is Phase.SignedOut }
        off.enter()
        assertSame(off, p)
        assertEquals("Waits for me", b.until("there") { it.ws!!.task(task) != null }.ws!!.task(task)!!.title)
    }
}
