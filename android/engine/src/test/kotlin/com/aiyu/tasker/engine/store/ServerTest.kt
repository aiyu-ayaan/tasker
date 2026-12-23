package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.net.MemoryStorage
import com.aiyu.tasker.engine.text.Edits
import com.aiyu.tasker.engine.text.linesOf
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.Executors

/** Against a running server with the demo data (`pnpm demo`); skipped without `TASKER_TEST_URL`. */
class ServerTest {
    private val url = System.getenv("TASKER_TEST_URL").orEmpty()
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)

    @Before fun needsServer() = assumeTrue(url.isNotEmpty())
    @After fun end() {
        scope.cancel()
        thread.close()
    }

    private suspend fun Tasker.until(what: String, test: (TaskerState) -> Boolean): TaskerState =
        withTimeoutOrNull(8_000) { state.first(test) } ?: throw AssertionError("$what; notice ${state.value.notice}, phase ${state.value.phase}")

    private suspend fun signedIn(): Tasker {
        val t = Tasker(MemoryStorage(), scope, OkHttpClient())
        t.start()
        t.useServer(url)
        assertTrue(t.state.value.phase is Phase.SignedOut)
        t.signIn("demo@example.com", "demo-password-1234", true)
        t.until("connected") { it.boot != null && it.live }
        return t
    }

    private fun test(block: suspend CoroutineScope.() -> Unit) = runBlocking(thread) { block() }
    private fun Tasker.task(id: String) = state.value.ws?.task(id)

    @Test
    fun changesReachTheOtherAndCanBeUndone() = test {
        val (a, b) = signedIn() to signedIn()
        val project = a.addProject("Android test", ProjectMode.Both)
        val id = a.addTask("One", Place(projectId = project))
        b.until("the new task arrives") { it.ws?.task(id)?.title == "One" }

        // Three in a row, without waiting: each builds on the one before.
        a.patch("task", id, mapOf("title" to JsonPrimitive("Two")))
        a.patch("task", id, mapOf("prio" to JsonPrimitive(1)))
        a.patch("task", id, mapOf("title" to JsonPrimitive("Three")))
        assertEquals("Three", a.task(id)!!.title)
        b.until("all three arrive") { it.ws?.task(id)?.let { t -> t.title == "Three" && t.prio == 1 } == true }

        a.undo(); a.until("undone once") { it.notice?.text == Notice.Text.Undone && it.ws?.task(id)?.title == "Two" }
        a.undo(); a.until("undone twice") { it.ws?.task(id)?.prio == 0 }
        a.undo(); a.until("undone three times") { it.ws?.task(id)?.title == "One" }

        val two = a.addTask("Second", Place(projectId = project))
        a.indent(two)
        a.until("indented") { it.ws?.task(two)?.parentId == id }
        a.outdent(two)
        a.until("outdented") { it.ws?.task(two)?.parentId == null }
        assertTrue(a.canMoveBy(two, -1))
        a.moveBy(two, -1)
        a.until("moved up") { s -> s.ws!!.task(two)!!.order < s.ws!!.task(id)!!.order }

        a.setMulti(setOf(id, two))
        a.bulk(Bulk.SetStatus(SetStatus.Progress))
        a.until("both in progress") { s -> listOf(id, two).all { s.ws!!.task(it)!!.status == SetStatus.Progress } }
        a.groupSelected()
        val up = a.until("grouped") { it.ws?.task(id)?.parentId != null }.ws!!.task(id)!!.parentId!!
        a.undo()
        a.until("ungrouped") { it.ws?.task(id)?.parentId == null && it.ws?.task(up) == null }

        a.addTask("Below", Place(parentId = id))
        a.toMilestone(id)
        val m = a.until("a milestone") { it.notice?.text == Notice.Text.NowMilestone }.selected!!
        a.releaseFrom(m)
        val release = a.until("a release") { it.notice?.text == Notice.Text.ReleaseCreated }.notice!!.link!!
        assertEquals(release, a.state.value.ws!!.releaseOf(a.state.value.ws!!.milestone(m)!!)!!.id)
        a.setMilestoneStatus(m, SetStatus.Done)
        a.until("done with an end") { it.ws?.milestone(m)?.let { x -> x.isDone() && x.endAuto && x.endDate != null } == true }
        a.archive("milestone", m)
        a.until("archived") { it.notice?.text == Notice.Text.Archived }
        a.setView(View.Archive)
        a.until("in the archive") { s -> s.archive?.entries?.any { it.id == m } == true }
        a.unarchive("milestone", m)
        a.until("back") { it.ws?.milestone(m)?.isArchived() == false }

        val third = a.addTask("Waits", Place(projectId = project))
        a.addDependency(third, m)
        a.until("depends") { m in it.ws!!.task(third)!!.deps }
        a.trash("task", third)
        a.until("trashed") { it.ws?.task(third) == null }
        a.setView(View.Trash)
        val entry = a.until("in the trash") { s -> s.trash?.entries?.any { it.title == "Waits" } == true }.trash!!.entries.first { it.title == "Waits" }
        a.restoreTrash(entry.id)
        a.until("restored") { it.ws?.task(third) != null }

        // A stale version is refused and the newer state shown.
        val old = b.until("restored there too") { it.ws?.task(third) != null }.ws!!.task(third)!!
        a.patch("task", third, mapOf("title" to JsonPrimitive("New")))
        a.until("changed") { it.ws!!.task(third)!!.version > old.version }
        // Both wrote in the same description, and neither saw the other's text.
        a.saveText("task", third, "", "one\n\ntwo")
        b.until("the description") { it.ws!!.task(third)!!.desc == "one\n\ntwo" }
        a.saveText("task", third, "one\n\ntwo", "ONE\n\ntwo")
        b.saveText("task", third, "one\n\ntwo", "one\n\ntwo!")
        b.until("both kept") { it.ws!!.task(third)!!.desc == "ONE\n\ntwo!" }
        a.until("both kept there") { it.ws!!.task(third)!!.desc == "ONE\n\ntwo!" }
        a.destroy("project", project)
        a.until("gone") { it.ws?.project(project) == null && it.notice?.text == Notice.Text.ProjectDestroyed }
        a.undo()
        a.until("and back") { it.ws?.project(project) != null }
        a.destroy("project", project)
        b.until("gone there too") { it.ws?.project(project) == null }
    }

    @Test
    fun aPictureAndAFolder() = test {
        val t = signedIn()
        val png = java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
        val project = t.state.value.boot!!.projects.first().id
        t.setView(View.Images)
        t.until("images") { it.images != null }
        val image = t.addImage("dot.png", png, png, "image/png", 1, 1, project)
        assertTrue(t.client.newCall(okhttp3.Request.Builder().url(t.imageUrl(image.id)).build()).execute().use { it.isSuccessful })
        t.addFolder("Test folder", project, null)
        val folder = t.until("a folder") { s -> s.folders.any { it.name == "Test folder" } }.folders.first { it.name == "Test folder" }
        t.sortIntoFolder(listOf(image.id), folder.id)
        t.until("sorted in") { s -> s.notice?.text == Notice.Text.ImagesMoved && s.images!!.any { it.id == image.id && it.folderId == folder.id } }
        t.undo()
        t.until("and out") { s -> s.images!!.any { it.id == image.id && it.folderId == image.folderId } }
        t.deleteFolder(folder.id, false)
        t.until("dissolved") { s -> s.folders.none { it.id == folder.id } }
        t.destroyImages(listOf(image.id))
        t.until("gone") { s -> s.images!!.none { it.id == image.id && it.deletedAt == null } }
    }

    @Test
    fun wrongPasswordAndSettings() = test {
        val t = signedIn()
        val before = t.state.value.settings.velocity
        t.setSettings(mapOf("velocity" to JsonPrimitive(before + 1)))
        assertEquals(before + 1, t.state.value.settings.velocity)
        t.signOut()
        t.until("signed out") { it.phase is Phase.SignedOut }
        assertEquals("demo@example.com", (t.state.value.phase as Phase.SignedOut).email)
        val e = runCatching { t.signIn("demo@example.com", "wrong", true) }.exceptionOrNull()
        assertTrue("$e", e is ApiException)
        t.signIn("demo@example.com", "demo-password-1234", false)
        assertEquals(before + 1, t.state.value.settings.velocity)
        t.setSettings(mapOf("velocity" to JsonPrimitive(before)))
        delay(300)
    }

    /** Two write in one line at the same moment, and one undoes only what is theirs. */
    @Test
    fun descriptionsAndWhoIsWhere() = test {
        val (a, b) = signedIn() to signedIn()
        assumeTrue(a.state.value.boot!!.live)
        val project = a.state.value.boot!!.projects.first { it.mode != ProjectMode.Notes }.id
        val id = a.addTask("Described together", Place(projectId = project))
        b.until("the task is there") { it.ws!!.item(id) != null }
        val pa = a.joinPage(id)!!
        val pb = b.joinPage(id)!!
        withTimeout(8_000) { pa.state.first { it.canWrite && it.doc != null }; pb.state.first { it.canWrite && it.doc != null } }
        pa.state.value.let { s -> assertTrue(pa.edit(Edits.replace(s.doc!!, listOf(0), 0, 0, "From A").doc, s.remote)) }
        withTimeout(8_000) { pb.state.first { it.doc!!.let(::linesOf).first().text == "From A" } }
        assertTrue("for telling the others", a.wroteAt.value > 0)

        val ra = a.joinPage(project)!!
        val rb = b.joinPage(project)!!
        val at = Where(View.Timeline, id, true)
        rb.setPlace(encodeWhere(at))
        suspend fun seen(w: Where?) = withTimeoutOrNull(8_000) { ra.state.first { s -> presentIn(listOf(s.people)).any { it.where == w } } }
        assertNotNull("a sees where b is", seen(at))
        assertFalse("nobody writes in the room of a project", ra.state.value.canWrite)
        rb.leave()
        assertNotNull("and that b left", withTimeoutOrNull(8_000) { ra.state.first { s -> presentIn(listOf(s.people)).none { it.where == at } } })
        withTimeout(5_000) { pa.state.first { !it.pending } }
        pa.leave(); pb.leave(); ra.leave()
        b.until("the text is stored") { it.ws!!.item(id)!!.desc == "From A" }
        a.destroy("task", id)
    }

    @Test
    fun writingTogether() = test {
        val (a, b) = signedIn() to signedIn()
        assumeTrue(a.state.value.boot!!.live)
        val project = a.state.value.boot!!.projects.first { it.mode != ProjectMode.Tasks }.id
        val id = a.addNote(project, title = "Together", desc = "Hello world\n\n- one\n- two")
        val pa = a.joinPage(id)!!
        val pb = b.joinPage(id)!!
        suspend fun LivePage.until(what: String, test: (String) -> Boolean): String =
            withTimeoutOrNull(8_000) { state.first { it.canWrite && test(text()) }; text() } ?: throw AssertionError("$what: ${state.value}")
        pa.until("a") { it.startsWith("Hello world|one|two") }
        pb.until("b") { it.startsWith("Hello world|one|two") }

        fun LivePage.type(at: Int, text: String) = state.value.let { s -> assertTrue(edit(Edits.replace(s.doc!!, listOf(0), at, at, text).doc, s.remote)) }
        pb.setCaret(com.aiyu.tasker.engine.text.Caret(listOf(0), 5))
        pa.type(0, "A: ")
        pb.type(11, " from B")
        pa.until("a has both") { it.startsWith("A: Hello world from B|") }
        pb.until("b has both") { it.startsWith("A: Hello world from B|") }
        assertEquals("the caret stays behind the word", 8, withTimeout(5_000) { pa.state.first { s -> s.people.any { it.caret?.offset == 8 } }.people.first { it.caret != null }.caret!!.offset })
        assertFalse("built on an old state", pa.edit(pa.state.value.doc!!, pa.state.value.remote - 1))

        pa.undo()
        pa.until("undone") { it.startsWith("Hello world from B|") }
        pb.until("undone there") { it.startsWith("Hello world from B|") }
        withTimeout(5_000) { pa.state.first { !it.pending } }
        pa.leave(); pb.leave()
        a.until("the text is stored") { s -> s.boot!!.notes.any { it.id == id && it.desc.startsWith("Hello world from B") } }
        a.destroy("note", id)
        b.until("gone") { s -> s.boot!!.notes.none { it.id == id } }
    }

    private fun LivePage.text() = state.value.doc?.let { d -> linesOf(d).joinToString("|") { it.text } }.orEmpty()

    @Test
    fun withoutSigningInThereIsNothing() = test {
        val t = Tasker(MemoryStorage(), scope, OkHttpClient())
        t.start()
        assertEquals(Phase.NoServer, t.state.value.phase)
        assertTrue(runCatching { t.useServer("http://127.0.0.1:9") }.exceptionOrNull() is ApiException)
        assertEquals(Phase.NoServer, t.state.value.phase)
        t.useServer(url)
        assertTrue(t.openLink("$url/s/prj_unknown"))
        t.until("not shared") { it.phase !is Phase.Open || it.error != null || it.boot?.projects?.isEmpty() == true }
    }
}
