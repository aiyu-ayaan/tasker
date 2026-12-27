package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.net.MemoryStorage
import com.aiyu.tasker.engine.seal.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import mockwebserver3.*
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/** Ends the app at any moment, starts it anew on the same files, with and without a connection. */
class CopyTest {
    @get:Rule val folder = TemporaryFolder()
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val server = MockWebServer()
    private var storage = MemoryStorage()
    private var scope = CoroutineScope(SupervisorJob() + thread)

    /** What stands at the server; `online` false: no answer at all. `deaf`: it does what one wants, but the answer is lost. */
    @Volatile private var online = true
    @Volatile private var deaf = false
    @Volatile private var hangs = false
    /** Changes get through, but nothing can be loaded. */
    @Volatile private var noData = false
    private var stale = false
    @Volatile private var user: String? = "u"
    private val tasks = CopyOnWriteArrayList<JsonObject>()
    private val answers = java.util.concurrent.ConcurrentHashMap<String, String>()
    /** Changes with their keys, also those that were answered from memory. */
    private val asked = CopyOnWriteArrayList<Pair<String, String?>>()
    private val sealed = com.aiyu.tasker.engine.seal.newKey()
    @Volatile private var hidden = false
    /** Somebody makes a project as soon as the app listens. */
    @Volatile private var late = false
    /** The session comes back over https only. */
    @Volatile private var secure = false
    @Volatile private var listened = false

    private fun task(id: String, title: String, version: Int = 1, project: String = "p", desc: String = "") =
        buildJsonObject { put("id", id); put("projectId", project); put("title", title); put("version", version); put("ref", 1); put("desc", desc) }

    @Before fun begin() {
        tasks += task("t", "First")
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val gone = MockResponse.Builder().onRequestStart(SocketEffect.ShutdownConnection).build()
                if (!online) return gone
                val path = request.url.encodedPath
                if (hangs) return MockResponse.Builder().headersDelay(60, java.util.concurrent.TimeUnit.SECONDS).build()
                if (path == "/api/health") return MockResponse(200, body = "{}")
                if (path == "/api/signup") return MockResponse(200, body = """{"open":false}""")
                if (path == "/api/login") user = "u".takeIf { "a@b.c" in request.body!!.utf8() } ?: "other"
                if (path == "/api/bootstrap" && request.url.queryParameter("file") != null)
                    return MockResponse(200, body = "{\"projects\":[{\"id\":\"g\",\"name\":\"Shared\"}]}")
                if (secure && request.headers["Cookie"] == null && path != "/api/login") return MockResponse(401, body = """{"error":"no session"}""")
                val who = user ?: return MockResponse(401, body = """{"error":"no session"}""")
                val body = request.body?.utf8().orEmpty()
                if (request.method != "GET" && path !in setOf("/api/login", "/api/logout")) {
                    val key = request.headers["idempotency-key"]
                    asked += "${request.method} $path $body" to key
                    val old = key?.let(answers::get)
                    stale = false
                    val answer = old ?: change(request.method, path, Json.parseToJsonElement(body).jsonObject).also { if (key != null && !stale) answers[key] = it }
                    return if (deaf) MockResponse.Builder().onResponseStart(SocketEffect.ShutdownConnection).build() else MockResponse(if (stale) 409 else 200, body = answer)
                }
                if (noData && path == "/api/bootstrap") return gone
                return when (path) {
                    "/api/me", "/api/login" -> MockResponse(200, okhttp3.Headers.headersOf("Set-Cookie", "tasker_session=x; Path=/; Max-Age=3600${if (secure) "; Secure" else ""}"), """{"account":{"id":"$who","email":"$who@b.c"}}""")
                    "/api/settings", "/api/logout" -> MockResponse(200, body = "{}")
                    "/api/events" -> if (!late) MockResponse(404, body = "{}") else {
                        listened = true
                        val news = "event: ready\ndata: {}\n\ndata: {\"event\":{\"type\":\"upsert\",\"kind\":\"project\",\"object\":{\"id\":\"n\",\"name\":\"New\"}}}\n\n"
                        // Stays open after that: connecting again would load everything anyway.
                        MockResponse.Builder().body(news + " ".repeat(100)).throttleBody(news.length.toLong(), 60, java.util.concurrent.TimeUnit.SECONDS).build()
                    }
                    // Later than everything else.
                    "/api/agents" -> MockResponse.Builder().body("{}").headersDelay(400, java.util.concurrent.TimeUnit.MILLISECONDS).build()
                    "/api/trash" -> MockResponse(200, body = """{"entries":[{"id":"x","kind":"task","title":"Binned"}]}""")
                    "/api/bootstrap" -> MockResponse(200, body = buildJsonObject {
                        putJsonArray("projects") {
                            addJsonObject { put("id", "p"); put("name", "Open") }
                            if (late && listened) addJsonObject { put("id", "n"); put("name", "New") }
                            if (hidden) addJsonObject { put("id", "s"); put("sealed", true); put("name", sealText(SealKey(sealed), "s", "Hidden project")) }
                        }
                        put("tasks", JsonArray(if (who == "u") tasks.toList() else emptyList()))
                        putJsonObject("access") { putJsonObject("p") { put("role", "owner") }; if (late && listened) putJsonObject("n") { put("role", "owner") } }
                        if (hidden) putJsonObject("keys") { put("s", toBase64Url(sealed)) }
                    }.toString())
                    else -> MockResponse(404, body = "{}")
                }
            }
        }
        server.start()
        storage.put("server", server.url("/").toString())
    }

    private fun change(method: String, path: String, o: JsonObject): String {
        if (path == "/api/kind/task") return JsonObject(task("", "") + o).also { tasks += it }.toString()
        if (method == "PATCH") {
            stale = tasks.none { path.endsWith("/" + it["id"]!!.jsonPrimitive.content) && it["version"] == o["version"] }
            if (stale) return JsonObject(mapOf("error" to JsonPrimitive("stale"), "current" to tasks.first { path.endsWith("/" + it["id"]!!.jsonPrimitive.content) })).toString()
            val i = tasks.indexOfFirst { path.endsWith("/" + it["id"]!!.jsonPrimitive.content) }
            return JsonObject(tasks[i] + o.getValue("changes").jsonObject + ("version" to JsonPrimitive(tasks[i]["version"]!!.jsonPrimitive.int + 1))).also { tasks[i] = it }.toString()
        }
        if ("\"trash\"" in o.toString()) tasks.removeAll { it["id"] == o["steps"]!!.jsonArray[0].jsonObject["id"] }
        return """{"count":1,"undo":[]}"""
    }

    @After fun end() { scope.cancel(); server.close(); thread.close() }

    private fun run(test: suspend () -> Unit) = runBlocking(thread) { test() }
    private suspend fun until(what: String, t: Tasker? = null, ms: Long = 10_000, ok: () -> Boolean) = try { withTimeout(ms) { while (!ok()) delay(5) } } catch (_: TimeoutCancellationException) {
        fail("$what: $asked ${t?.state?.value?.run { "$phase waiting $waiting tasks ${boot?.tasks?.map { it.title }} $notice" }}")
    }
    private fun files(): List<File> = folder.root.walk().filter { it.isFile }.toList()
    private fun kept(name: String) = files().filter { it.name == name }.joinToString { it.readText() }
    private val Tasker.titles get() = state.value.boot?.tasks.orEmpty().map { it.title }

    private suspend fun begun(): Tasker {
        scope.cancel()
        scope = CoroutineScope(SupervisorJob() + thread)
        return Tasker(storage, scope, OkHttpClient(), SealWords(), folder.root).also { it.start() }
    }
    private suspend fun loaded(): Tasker = begun().also { t -> until("loaded", t) { t.state.value.boot != null && kept("data").isNotEmpty() && !t.state.value.loading } }

    private fun rename(t: Tasker, id: String, title: String) = t.patch("task", id, mapOf("title" to JsonPrimitive(title)))

    @Test
    fun `opens without a connection, and what waits is sent in order with the same keys after a restart`() = run {
        loaded()
        online = false
        val b = begun()
        until("opens from the copy", b) { b.titles == listOf("First") }
        assertTrue(b.state.value.phase is Phase.Open)
        rename(b, "t", "Second")
        val made = b.addTask("New", Place(projectId = "p"))
        rename(b, made, "New one")
        until("written down", b) { "New one" in kept("queue") }
        assertEquals(3, b.state.value.waiting)

        val c = begun()
        until("there again", c) { c.titles == listOf("Second", "New one") }
        assertEquals(3, c.state.value.waiting)
        val keys = Json.parseToJsonElement(kept("queue")).jsonObject.getValue("changes").jsonArray.map { it.jsonObject["key"]!!.jsonPrimitive.content }
        online = true
        c.hurry()
        until("sent", c) { asked.size == 3 && c.state.value.waiting == 0 }
        assertEquals(keys.map { "$it-0" }, asked.map { it.second })
        assertEquals(listOf("PATCH /api/kind/task/t", "POST /api/kind/task", "PATCH /api/kind/task/$made"), asked.map { it.first.substringBefore(" {") })
        assertEquals(listOf("Second", "New one"), tasks.map { it["title"]!!.jsonPrimitive.content })
        until("nothing is left in the file", c) { kept("queue") == """{"changes":[],"clashes":[]}""" }
    }

    @Test
    fun `ended between sending and the answer, nothing is made twice`() = run {
        val a = loaded()
        deaf = true
        a.addTask("Once", Place(projectId = "p"))
        until("arrived there", a) { tasks.size == 2 }
        deaf = false
        val b = begun()
        until("sent again", b) { asked.size >= 2 && b.state.value.boot != null && b.state.value.waiting == 0 }
        assertEquals(1, asked.map { it.second }.distinct().size)
        assertEquals(2, tasks.size)
        assertEquals(listOf("First", "Once"), b.titles)
    }

    @Test
    fun `an ended session leads to the sign-in page, and only the same person gets what waits`() = run {
        val a = loaded()
        online = false
        rename(a, "t", "Mine")
        until("written down", a) { "Mine" in kept("queue") }
        online = true
        user = null
        val b = begun()
        until("sign-in page", b) { b.state.value.phase is Phase.SignedOut }
        assertNull(b.state.value.boot)
        b.signIn("other@b.c", "x", true)
        until("somebody else", b) { b.state.value.account?.id == "other" && b.state.value.boot != null }
        assertEquals(emptyList<String>(), b.titles)
        assertEquals(0, b.state.value.waiting)
        delay(200)
        assertTrue("$asked", asked.isEmpty())
        user = null
        val c = begun()
        until("sign-in page again", c) { c.state.value.phase is Phase.SignedOut }
        c.signIn("a@b.c", "x", true)
        until("sent", c) { asked.size == 1 && c.state.value.waiting == 0 }
        assertEquals("Mine", tasks[0]["title"]!!.jsonPrimitive.content)
    }

    @Test
    fun `broken files are as good as none`() = run {
        val a = loaded()
        online = false
        rename(a, "t", "Kept")
        until("written down", a) { "Kept" in kept("queue") }
        files().filter { it.name == "data" }.forEach { it.writeText("{\"boot\":") }
        val queue = files().first { it.name == "queue" }
        queue.writeText(queue.readText().replace("\"changes\":[", "\"changes\":[{\"works\":[{\"type\":\"unknown\"}]},5,"))
        online = true
        val b = begun()
        until("starts, and what can be read is sent", b) { b.titles == listOf("Kept") || asked.isNotEmpty() }
        queue.writeText("\u0000")
        val c = begun()
        until("starts", c) { c.state.value.boot != null }
    }

    @Test
    fun `an answer that comes late does not bring back what was before it`() = run {
        val t = begun()
        until("loaded", t) { t.titles == listOf("First") && t.state.value.agents == null }
        until("the agents too", t) { t.state.value.agents != null }
        assertFalse("still says that it is fetching", t.state.value.fetching)
    }

    @Test
    fun `a project made elsewhere is mine without a restart`() = run {
        late = true
        val t = begun()
        until("heard of", t) { t.state.value.boot?.projects.orEmpty().any { it.id == "n" } }
        until("and open for writing", t, 5_000) { t.state.value.owns("n") }
    }

    @Test
    fun `a server that wants https for its session says so`() = run {
        secure = true
        val t = begun()
        until("sign-in page", t) { t.state.value.phase is Phase.SignedOut }
        val why = runCatching { t.signIn("a@b.c", "x", true) }.exceptionOrNull()
        assertTrue("$why", why?.message.orEmpty().contains("https"))
        delay(200)
        assertFalse("not as if a session had ended", (t.state.value.phase as Phase.SignedOut).ended)
    }

    @Test
    fun `signing out takes the copy along`() = run {
        val a = loaded()
        assertTrue(files().isNotEmpty())
        a.signOut()
        until("nothing left", a) { files().isEmpty() && storage.get("user") == null }
        user = null
        online = false
        val b = begun()
        until("no connection, and no data", b) { b.state.value.phase is Phase.Unreachable }
        assertNull(b.state.value.boot)
        assertTrue(files().isEmpty())
    }

    @Test
    fun `a guest gets no copy, and none of the person who was here`() = run {
        val a = loaded()
        a.signOut()
        until("signed out", a) { files().isEmpty() && storage.get("user") == null }
        user = null
        val b = begun()
        until("sign-in page", b) { b.state.value.phase is Phase.SignedOut }
        assertTrue(b.openLink(server.url("/s/g").toString()))
        until("open as a guest", b) { b.state.value.boot?.projects?.singleOrNull()?.name == "Shared" }
        delay(1_300)
        assertTrue("${files()}", files().isEmpty())
    }

    @Test
    fun `a server that does not answer keeps nobody from the copy`() = run {
        loaded()
        hangs = true
        val from = System.nanoTime()
        val b = begun()
        until("shown at once", b) { b.titles == listOf("First") }
        assertTrue("${(System.nanoTime() - from) / 1_000_000} ms", System.nanoTime() - from < 2_000_000_000)
        assertFalse(b.state.value.starting || b.state.value.live)
        assertTrue("says that it is still asking", b.state.value.fetching)
        rename(b, "t", "Meanwhile")
        until("written down", b) { "Meanwhile" in kept("queue") }
        hangs = false
        until("catches up by itself", b, 30_000) { asked.size == 1 && b.state.value.waiting == 0 }
        until("and is done asking", b) { !b.state.value.fetching }
    }

    @Test
    fun `signed in but no copy yet, it says that there is no connection and goes on by itself`() = run {
        loaded()
        scope.cancel()
        delay(200)
        folder.root.listFiles()!!.forEach { it.deleteRecursively() }
        online = false
        val b = begun()
        until("says so", b) { b.state.value.phase is Phase.Unreachable && !b.state.value.starting }
        online = true
        until("goes on", b) { b.titles == listOf("First") }
    }

    @Test
    fun `a session that ends while the app is open takes the data out of sight`() = run {
        val a = loaded()
        user = null
        rename(a, "t", "Waits")
        until("sign-in page", a) { (a.state.value.phase as? Phase.SignedOut)?.ended == true }
        assertNull(a.state.value.boot)
        a.signIn("a@b.c", "x", true)
        until("sent after signing in", a) { tasks[0]["title"]!!.jsonPrimitive.content == "Waits" && a.state.value.waiting == 0 }
    }

    @Test
    fun `deleting, undoing and the trash survive a restart`() = run {
        val a = loaded()
        a.setView(View.Trash)
        until("trash", a) { a.state.value.trash != null }
        deaf = true
        a.trash("task", "t")
        until("on its way", a) { asked.isNotEmpty() }
        a.undo()
        a.restoreTrash("x")
        assertEquals(listOf("First"), a.titles)
        until("written down", a) { kept("queue").let { "\"back\"" in it && "\"restore\"" in it } }
        online = false
        val b = begun()
        until("as before", b) { b.state.value.waiting == 3 }
        assertEquals(listOf("First"), b.titles)
    }

    @Test
    fun `texts of encrypted projects and their keys are not readable in the files`() = run {
        hidden = true
        tasks += task("h", sealText(SealKey(sealed), "s", "Hidden title"), project = "s", desc = sealText(SealKey(sealed), "s", "Hidden text"))
        val a = loaded()
        assertTrue("Hidden title" in a.titles)
        online = false
        rename(a, "h", "Hidden change")
        a.addTask("Hidden new", Place(projectId = "s"))
        a.trash("task", "h")
        until("written down", a) { kept("queue").let { "\"create\"" in it && "\"steps\"" in it } }
        val b = begun()
        until("opens, closed up", b) { b.state.value.locked == setOf("s") && b.state.value.waiting == 3 }
        rename(b, "h", "Encrypted and more")
        assertEquals("text cannot be changed without the key", 3, b.state.value.waiting)
        for (f in files()) f.readText().let { assertFalse(f.name + it, "Hidden" in it || toBase64Url(sealed) in it || "\"keys\"" in it) }
        online = true
        b.hurry()
        until("sent once the key is there", b) { asked.size == 3 && b.state.value.waiting == 0 }
        assertTrue("sealed for the server as well", asked.none { "Hidden" in it.first || "Encrypted" in it.first })
        until("open again", b) { "Hidden new" in b.titles }
        delay(1_300)
        for (f in files()) f.readText().let { assertFalse(f.name + it, "Hidden" in it) }
    }

    @Test
    fun `with a key of the device encrypted projects open without a connection, and nothing readable lies there`() = run {
        storage = MemoryStorage(keystore = true).apply { map += storage.map }
        hidden = true
        tasks += task("h", sealText(SealKey(sealed), "s", "Hidden title"), project = "s", desc = sealText(SealKey(sealed), "s", "Hidden text"))
        val a = loaded()
        rename(a, "h", "Hidden change")
        until("sent", a) { a.state.value.waiting == 0 && asked.size == 1 }
        until("written down", a) { kept("keys").isNotEmpty() && kept("later").isNotEmpty() }
        online = false
        val b = begun()
        until("opens", b) { b.state.value.boot != null }
        assertEquals(emptySet<String>(), b.state.value.locked)
        assertTrue("${b.titles}", "Hidden change" in b.titles)
        rename(b, "h", "Hidden again")
        b.addTask("Hidden new", Place(projectId = "s"))
        until("written down", b) { "\"create\"" in kept("queue") }
        val c = begun()
        until("still there", c) { c.titles.containsAll(listOf("Hidden again", "Hidden new")) && c.state.value.waiting == 2 }
        for (f in files()) f.readText().let { assertFalse(f.name + it, "Hidden" in it || toBase64Url(sealed) in it || "\"keys\"" in it) }
        online = true
        c.hurry()
        until("sent", c) { asked.size == 3 && c.state.value.waiting == 0 }
        assertTrue("sealed for the server as well", asked.none { "Hidden" in it.first })
        c.signOut()
        until("gone", c) { files().isEmpty() }
    }

    /** Refused because somebody else wrote there, and the app ends before it knows more. */
    private suspend fun refused(id: String, there: String): Tasker {
        val a = loaded()
        noData = true
        tasks.replaceAll { if (it["id"]!!.jsonPrimitive.content == id) JsonObject(it + ("title" to JsonPrimitive(there)) + ("version" to JsonPrimitive(2))) else it }
        rename(a, id, "Hidden or mine")
        until("refused and written down", a) { "\"refused\"" in kept("queue") }
        assertEquals(emptyList<Clash>(), a.state.value.clashes)
        val b = begun()
        until("opens", b) { b.state.value.boot != null }
        // The first try to load fails.
        delay(500)
        noData = false
        until("the question is there", b, 20_000) { b.state.value.clashes.size == 1 && b.state.value.waiting == 0 }
        until("and written down", b) { "\"refused\"" !in kept("queue") && "\"clashes\":[]" !in kept("queue") }
        return b
    }

    @Test
    fun `a refused change becomes a question even if the app ends in between, and the question stays`() = run {
        refused("t", "Theirs")
        online = false
        val c = begun()
        until("still there", c) { c.state.value.clashes.size == 1 }
        val q = c.state.value.clashes.single()
        assertEquals("Hidden or mine" to "Theirs", q.mineOf("title") to q.theirsOf("title"))
        c.answer(q, Answer.Mine)
        online = true
        c.hurry()
        until("answered and sent", c) { tasks[0]["title"]!!.jsonPrimitive.content == "Hidden or mine" && c.state.value.waiting == 0 }
        until("nothing left", c) { kept("queue") == """{"changes":[],"clashes":[]}""" }
    }

    @Test
    fun `a question of an encrypted project is not readable in the file and opens with the key`() = run {
        hidden = true
        tasks += task("h", sealText(SealKey(sealed), "s", "Hidden title"), project = "s")
        refused("h", sealText(SealKey(sealed), "s", "Hidden there"))
        for (f in files()) f.readText().let { assertFalse(f.name + it, "Hidden" in it) }
        online = false
        val c = begun()
        until("opens without the key", c) { c.state.value.boot != null }
        assertEquals(emptyList<Clash>(), c.state.value.clashes)
        online = true
        c.hurry()
        until("there with the key", c) { c.state.value.clashes.singleOrNull()?.theirsOf("title") == "Hidden there" }
    }
}
