package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.*
import com.aiyu.tasker.engine.text.Edits
import com.aiyu.tasker.engine.text.linesOf
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import okhttp3.HttpUrl.Companion.toHttpUrl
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

    /** What is drawn ahead must be what comes out; as `work.test.ts`. */
    @Test
    fun whatIsDrawnAheadIsWhatTheServerMakesOfIt() = test {
        var lose = false
        val http = OkHttpClient.Builder().cookieJar(SessionCookies(MemoryStorage())).addInterceptor { chain ->
            val answer = chain.proceed(chain.request())
            if (lose && chain.request().method != "GET") {
                lose = false
                answer.close()
                throw java.io.IOException("lost on the way")
            }
            answer
        }.build()
        val net = Http(http, "parity").apply { server = "$url/".toHttpUrl() }
        net.send("POST", "/api/login", obj("email" to "demo@example.com", "password" to "demo-password-1234", "keepSignedIn" to false))
        lateinit var base: Bootstrap
        suspend fun load() { base = net.get("/api/bootstrap") }
        load()

        fun make(kind: String, vararg input: Pair<String, Any?>) = Work.Create(kind, JsonObject(obj(*input) + ("id" to JsonPrimitive(ownId(kind)))))
        suspend fun send(works: List<Work>, key: String = newKey()) = perform(works, key, net, { base }) { base = it(base) }
        val project = make("project", "name" to "Parity")
        send(listOf(project))
        load()
        val p = project.id
        /** Without what only the server knows; the release a finished task is stamped with is its business. */
        fun plain(b: Bootstrap) = KINDS.mapValues { (name, kind) ->
            kind.of(b).map { kind.fields(it) }
                .filter { it["projectId"]?.jsonPrimitive?.content.let { of -> of == null || of == p } }
                // shortcut: a heading is drawn behind those of all projects, the server counts per project (as `work.ts`).
                .map { x -> JsonObject(x - setOf("version", "ref", "updatedAt", "createdAt", "color", "doneAt", "releasedIn") - (if (name == "heading") setOf("order") else emptySet<String>()) + ("done" to JsonPrimitive(x["doneAt"].let { it != null && it !is JsonNull }))) }
                .sortedBy { it["id"]!!.jsonPrimitive.content }
        }
        /** Draws, sends, loads and compares. */
        suspend fun check(vararg works: Work): List<JsonObject> {
            val ahead = works.fold(base, ::draw)
            val done = send(works.toList())
            load()
            plain(base).forEach { (kind, list) -> assertEquals(kind, plain(ahead)[kind], list) }
            assertEquals("drawn once more it must not change anything", plain(base), plain(works.fold(base, ::draw)))
            return done.undo
        }
        fun task(vararg more: Pair<String, Any?>) = make("task", "projectId" to p, *more)

        val milestone = make("milestone", "projectId" to p, "title" to "Spring")
        val group = make("group", "projectId" to p, "title" to "Tools")
        check(milestone, group)
        val parent = task("title" to "Beds", "milestoneId" to milestone.id, "tags" to listOf("soil"))
        check(parent, task("title" to "Dig", "parentId" to parent.id), task("groupId" to group.id))
        val section = task("title" to "Plan", "doc" to true)
        check(section, task("title" to "Paths", "parentId" to section.id))
        val note = make("note", "projectId" to p, "parentId" to null, "title" to "Ideas", "desc" to "")
        check(note, make("note", "projectId" to p, "parentId" to note.id, "desc" to "x"))
        check(make("term", "projectId" to p, "term" to "Loam"), make("pillar", "projectId" to p, "name" to "Calm"), make("mark", "projectId" to p, "emoji" to "🌱", "name" to "Seed"))
        val release = make("release", "projectId" to p, "title" to "One")
        check(make("catalog", "projectId" to p, "name" to "Seeds", "columns" to emptyList<String>(), "rows" to emptyList<String>()), release)
        check(make("stage", "releaseId" to release.id, "name" to "Shop"), make("heading", "releaseId" to release.id, "title" to "New"))

        val (a, b, c, d) = listOf("a", "b", "c", "d").map { task("title" to it, "groupId" to group.id).also { w -> check(w) }.id }
        val first = plain(base)
        val w1 = editOf(base, "task", a, obj("status" to "progress"))
        val w2 = editOf(draw(base, w1), "task", a, obj("title" to "A", "tags" to listOf("x")))
        val back = check(w1, w2, editOf(draw(draw(base, w1), w2), "task", b, obj("status" to "done")))
        check(stepsOf(base, back))
        assertEquals("undone", first, plain(base))
        fun move(id: String, vararg target: Pair<String, Any?>) =
            stepsOf(base, listOf(obj("op" to "move", "id" to id, "version" to 1, "target" to obj(*target))))
        check(move(d, "groupId" to group.id, "index" to 1))
        check(move(b, "parentId" to a, "index" to 0))
        check(placeOf(base, listOf(d, c), obj("groupId" to group.id, "index" to 0)))
        check(placeOf(base, listOf(d, c), obj("parentId" to a)))
        check(stepsOf(base, listOf(obj("op" to "archive", "kind" to "task", "id" to c))))
        check(stepsOf(base, listOf(obj("op" to "trash", "kind" to "task", "id" to d))), Work.Purge)
        val (x, y) = listOf("x", "y").map { task("title" to it, "doc" to true).also { w -> check(w) }.id }
        check(stepsOf(base, listOf(obj("op" to "outline", "projectId" to p, "rows" to listOf(obj("id" to section.id, "level" to 1), base.tasks.first { it.parentId == section.id }.let { obj("id" to it.id, "level" to 2) }, obj("id" to y, "level" to 1), obj("id" to x, "level" to 2))))))

        val once = task("title" to "once")
        val edit = editOf(draw(base, once), "task", once.id, obj("title" to "once!"))
        val key = newKey()
        lose = true
        assertEquals(0, (runCatching { send(listOf(once, edit), key) }.exceptionOrNull() as ApiException).status)
        send(listOf(once, edit), key)
        load()
        assertEquals(listOf("once!"), base.tasks.filter { it.projectId == p && it.title.startsWith("once") }.map { it.title })

        check(stepsOf(base, listOf(obj("op" to "trash", "kind" to "project", "id" to p))), Work.Purge)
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
        t.patch("project", project, mapOf("iconImageId" to JsonPrimitive(image.id)))
        t.until("its icon") { s -> s.canUndo && s.ws!!.project(project)!!.iconImageId == image.id }
        t.undo()
        t.until("the emoji again") { it.ws!!.project(project)!!.iconImageId == null }
        t.patch("project", project, mapOf("iconImageId" to JsonPrimitive(image.id)))
        t.until("its icon again") { it.ws!!.project(project)!!.iconImageId == image.id }
        t.destroyImages(listOf(image.id))
        t.until("without its icon") { it.ws!!.project(project)!!.iconImageId == null }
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
        a.numbered(id)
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
        b.until("the text is stored") { it.ws?.item(id)?.desc == "From A" }
        a.destroy("task", id)
    }

    @Test
    fun writingTogether() = test {
        val (a, b) = signedIn() to signedIn()
        assumeTrue(a.state.value.boot!!.live)
        val project = a.state.value.boot!!.projects.first { it.mode != ProjectMode.Tasks }.id
        val id = a.addNote(project, title = "Together", desc = "Hello world\n\n- one\n- two")
        assertNull("no room before the server has it", a.joinPage(id))
        a.until("sent") { !it.unsent(id) }
        b.until("arrived") { s -> s.boot!!.notes.any { it.id == id } }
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
