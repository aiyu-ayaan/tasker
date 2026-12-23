package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.net.MemoryStorage
import com.aiyu.tasker.engine.seal.KeyState
import com.aiyu.tasker.engine.text.Edits
import com.aiyu.tasker.engine.text.FileLink
import com.aiyu.tasker.engine.text.linesOf
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.util.concurrent.Executors

/** In projects the web has encrypted. Started by `src/server/androidSealed.ts`, which checks afterwards what the server has. */
class SealedServerTest {
    private val url = System.getenv("TASKER_TEST_URL").orEmpty()
    private val key = System.getenv("TASKER_TEST_KEY").orEmpty()
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)

    @Before fun needsServer() = assumeTrue(url.isNotEmpty() && key.isNotEmpty())
    @After fun end() {
        scope.cancel()
        thread.close()
    }

    private suspend fun Tasker.until(what: String, test: (TaskerState) -> Boolean): TaskerState =
        withTimeoutOrNull(8_000) { state.first(test) } ?: throw AssertionError("$what; notice ${state.value.notice}")
    private suspend fun LivePage.until(what: String, test: (String) -> Boolean): String =
        withTimeoutOrNull(8_000) { state.first { it.canWrite && test(text()) }; text() } ?: throw AssertionError("$what: ${state.value}")
    private fun LivePage.text() = state.value.doc?.let { d -> linesOf(d).joinToString("|") { it.text } }.orEmpty()
    private fun LivePage.type(at: Int, text: String) = state.value.let { s -> assertTrue(edit(Edits.replace(s.doc!!, listOf(0), at, at, text).doc, s.remote)) }

    private suspend fun signedIn(): Tasker = Tasker(MemoryStorage(), scope, OkHttpClient()).also {
        it.start()
        it.useServer(url)
        it.signIn("demo@example.com", "demo-password-1234", true)
        it.until("connected") { s -> s.boot != null && s.live }
    }

    @Test
    fun everythingWorksWithTheKey(): Unit = runBlocking(thread) {
        val a = signedIn()
        assertEquals("closed", 2, a.state.value.locked.size)
        assertEquals(KeyState.Locked, a.keyState())
        assertTrue(a.state.value.boot!!.tasks.none { "Hidden" in it.title })
        assertFalse(a.enterRecoveryKey(key.dropLast(1) + "?"))
        assertTrue(a.enterRecoveryKey(key.lowercase()))
        a.until("open") { it.locked.isEmpty() }
        val b = signedIn().also { assertTrue(it.enterRecoveryKey(key)); it.until("open") { s -> s.locked.isEmpty() } }
        fun project(name: String) = a.state.value.boot!!.projects.first { it.name == name }.id
        val (one, two, open) = listOf("Hidden one", "Hidden two", "Open").map(::project)
        val first = a.state.value.boot!!.tasks.first { it.projectId == one }
        assertEquals(listOf("Hidden label"), first.tags)

        // Writing, undoing, and what the server cannot do itself.
        a.patch("task", first.id, mapOf("title" to JsonPrimitive("Hidden new title")))
        b.until("the title arrives open") { it.ws!!.task(first.id)!!.title == "Hidden new title" }
        a.until("confirmed") { it.canUndo }
        a.undo()
        b.until("undone") { it.ws!!.task(first.id)!!.title == "Hidden task of Hidden one" }
        a.duplicate(first.id)
        a.until("copied") { s -> s.boot!!.tasks.any { it.title == "Hidden task of Hidden one (copy)" } }
        a.toSubtasks(first.id)
        val step = a.until("a subtask") { s -> s.boot!!.tasks.any { it.title == "Hidden step" && it.parentId == first.id } }.boot!!.tasks.first { it.title == "Hidden step" }
        assertTrue("$${step.ref}" in a.state.value.ws!!.task(first.id)!!.desc)
        val second = a.state.value.boot!!.tasks.first { it.projectId == two }
        a.setMulti(setOf(first.id, second.id))
        a.bulk(Bulk.Tag("Hidden tag", true))
        a.until("labels in both") { s -> listOf(first.id, second.id).all { "Hidden tag" in s.ws!!.task(it)!!.tags } }
        a.archive("task", step.id)
        a.until("archived") { it.ws!!.task(step.id) == null }
        a.setView(View.Archive)
        a.searchArchive("hidden STEP")
        a.until("found in the archive") { it.archive?.entries?.singleOrNull()?.id == step.id }
        val drawing = a.addDrawing(first.id)
        a.until("a drawing") { s -> s.boot!!.drawings.any { it.name == drawing } }

        // Between projects with different keys, and out into a readable one.
        a.move(second.id, Place(projectId = one))
        a.until("moved") { it.ws!!.task(second.id)!!.projectId == one }
        assertEquals("Hidden task of Hidden two", a.state.value.ws!!.task(second.id)!!.title)
        val out = a.addTask("Readable now", Place(projectId = one))
        a.move(out, Place(projectId = open))
        b.until("moved out") { it.ws!!.task(out)?.let { t -> t.projectId == open && t.title == "Readable now" } == true }

        // Pictures and files.
        val png = java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
        val image = a.addImage("Hidden.png", png, png, "image/png", 1, 1, one)
        a.setView(View.Images)
        a.until("its name") { s -> s.images?.any { it.id == image.id && it.name == "Hidden.png" } == true }
        fun bytes(of: Tasker) = of.client.newCall(Request.Builder().url(of.imageUrl(image.id)).build()).execute().use { it.code to it.body.bytes() }
        val (code, shown) = withContext(Dispatchers.IO) { bytes(b) }
        assertEquals(200, code)
        assertArrayEquals(png, shown)
        val file = a.addFile(one, "Hidden.txt", "Hidden content".toByteArray().toRequestBody())
        val to = File.createTempFile("tasker", ".txt").also { it.delete() }
        b.download(FileLink(file.id, "txt"), to)
        assertEquals("Hidden content", to.readText())
        to.delete()

        // Together in one page, which nobody but these two could have made.
        val id = a.addNote(one, title = "Hidden page", desc = "Hello")
        val pa = a.joinPage(id)!!
        val pb = b.joinPage(id)!!
        pa.until("a") { it.startsWith("Hello") }
        pb.until("b") { it.startsWith("Hello") }
        pa.type(0, "Hidden: from A ")
        pb.until("b sees it") { it.startsWith("Hidden: from A Hello") }
        pb.type("Hidden: from A Hello".length, " from B")
        pa.until("a sees it") { it.startsWith("Hidden: from A Hello from B") }
        withTimeout(8_000) { pa.state.first { !it.pending }; pb.state.first { !it.pending } }
        pa.leave(); pb.leave()
        a.until("the text is stored") { s -> s.boot!!.notes.any { it.id == id && it.desc == "Hidden: from A Hello from B" } }

        // A link carries the key, and only that opens it.
        a.api.setShareLink(one, "everyone", "view")
        val link = a.api.shareLink(one)
        assertTrue(link.contains("#key=$one."))
        val guest = Tasker(MemoryStorage(), scope, OkHttpClient()).also { it.start() }
        assertTrue(guest.openLink(link))
        guest.until("a guest reads it") { s -> s.boot?.notes?.any { it.title == "Hidden page" } == true && s.locked.isEmpty() }
        val other = Tasker(MemoryStorage(), scope, OkHttpClient()).also { it.start() }
        assertTrue(other.openLink(link.substringBefore('#')))
        assertEquals(setOf(one), other.until("without the key it is closed") { it.boot != null }.locked)

        a.signOut()
        a.until("signed out") { it.phase is Phase.SignedOut }
    }
}
