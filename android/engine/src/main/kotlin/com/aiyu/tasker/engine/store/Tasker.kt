package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.canvas.*
import com.aiyu.tasker.engine.live.LiveKey
import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.live.LiveSealing
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.live.LiveListener
import com.aiyu.tasker.engine.live.LiveSocket
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.net.*
import com.aiyu.tasker.engine.seal.*
import com.aiyu.tasker.engine.text.FileLink
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.*
import okhttp3.Cookie
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.time.LocalDate
import java.util.Base64
import java.util.UUID
import kotlin.math.max

/** Where a task goes. Only what is set changes; `Place.Unsorted` clears every container. */
data class Place(
    val projectId: String? = null,
    val parentId: String? = null,
    val milestoneId: String? = null,
    val groupId: String? = null,
    val releaseId: String? = null,
    val doc: Boolean = false,
    /** Position among its new siblings; `null` is the end. */
    val index: Int? = null,
)

sealed interface Bulk {
    data class SetStatus(val status: com.aiyu.tasker.engine.model.SetStatus) : Bulk
    data class Prio(val prio: Int) : Bulk
    data class SetMark(val mark: Mark?) : Bulk
    data class Tag(val tag: String, val add: Boolean) : Bulk
    data class Move(val place: Place) : Bulk
    data object Archive : Bulk
    data object Trash : Bulk
}

private const val UNDO_DEPTH = 25
/** Where the server sends the browser after signing in elsewhere; `isAppRedirect` in `src/server/oauth.ts` knows it. */
private const val OAUTH_LINK = "web+tasker:oauth"
/** What the code from the browser is for. */
private const val SIGN_IN = "in"
private const val CONNECT = "link"
private const val RELOAD_MS = 400L
private const val ASK_AGAIN_MS = 5_000L

/** One step for `/api/steps`. */
private fun step(op: String, vararg more: Pair<String, Any?>): JsonObject = obj("op" to op, *more)

/**
 * The app without its surface: everything `src/client/store.ts` does. The surface shows [state] and calls these.
 * [scope] must run on one thread, the one that calls. What talks to the server runs there and reports through
 * `state.notice`. Functions that `suspend` answer directly and throw `ApiException`.
 */
class Tasker(
    private val storage: Storage, private val scope: CoroutineScope, http: OkHttpClient, words: SealWords = SealWords(),
    /** Where the copy for working without a connection lies; null: there is none. Must not go into backups. */
    files: File? = null,
    private val local: LocalServer? = null,
) {
    private val now = MutableStateFlow(TaskerState())
    val state: StateFlow<TaskerState> get() = now
    private var s: TaskerState by object {
        operator fun getValue(t: Any?, p: Any?) = now.value
        operator fun setValue(t: Any?, p: Any?, v: TaskerState) { now.value = v }
    }

    private val cookies = SessionCookies(storage)
    private val sealer = Sealer(words)
    /** With the session, for pictures from the server. */
    val client: OkHttpClient = http.newBuilder().cookieJar(cookies).addInterceptor(OpenFiles(sealer)).build()
    private val net = Http(client, UUID.randomUUID().toString(), sealer).also { it.ahead = { outbox.flushed() } }
    /** For what only one dialog needs: tokens, people, sharing, changelog, history, imports, board layouts. */
    val api: TaskerApi = HttpApi(net)

    private val copy = Copy(files, storage)

    init {
        copy.onUnsent = ::count
        sealer.onChange = { scope.launch { socket?.resealed() } }
    }

    /* ---- Server and account */

    /** Reads what is stored and goes on from there. Once, at the start. */
    fun start() {
        folds = storage.get("collapsed")?.let { runCatching { json.decodeFromString(FOLDS, it) }.getOrNull() }.orEmpty()
        s = s.copy(
            scope = storage.get("scope") ?: TaskerState.ALL,
            view = View.entries.find { it.name == storage.get("view") } ?: View.Notes,
            planLayout = if (storage.get("layout") == Layout.Cards.name) Layout.Cards else Layout.List,
            hideDone = storage.get("hideDone") != null,
            projectsFolded = storage.get("projectsFolded") != null,
            collapsed = folds,
        )
        net.server = storage.get("server")?.toHttpUrlOrNull()
        if (net.server == null && !onDevice) s = s.copy(phase = Phase.NoServer) else retry()
    }

    /** As one would write it, without the slash at the end. */
    private val address: String get() = net.server.toString().trimEnd('/')

    /** This build can also run for one person alone, without a server elsewhere. */
    val canWorkAlone: Boolean get() = local?.available == true
    /** It does. */
    val onDevice: Boolean get() = storage.get("local") != null && canWorkAlone

    /** The server on this device takes the place of one elsewhere. */
    suspend fun workAlone() {
        storage.put("local", "1")
        connect()
    }

    /** Starts the server on this device, and gives the way to sign in there. */
    private suspend fun startOwn(): LocalServer.Running {
        val own = try { local!!.start() } catch (e: IOException) { throw ApiException(e.message.orEmpty(), 0) }
        net.server = own.origin.toHttpUrlOrNull()
        storage.put("server", net.server.toString())
        return own
    }

    /** It takes a moment to answer, and longer the first time. */
    private suspend fun signInOwn(own: LocalServer.Running) {
        var left = 300
        while (runCatching { net.send("GET", "/api/health") }.isFailure) {
            if (--left == 0) throw ApiException("", 0)
            delay(100)
        }
        net.answer(net.request("/api/local?key=${own.key}").build()) { }
    }

    /** Checks `/api/health`; https is tried first if the address has no scheme. Throws if there is no Tasker. */
    suspend fun useServer(address: String) {
        val given = address.trim().trimEnd('/')
        val before = net.server
        var failed = ApiException("", 0)
        for (url in if ("://" in given) listOf(given) else listOf("https://$given", "http://$given")) {
            net.server = "$url/".toHttpUrlOrNull() ?: continue
            try {
                net.send("GET", "/api/health")
            } catch (e: ApiException) {
                failed = e
                continue
            }
            storage.put("server", net.server.toString())
            connect()
            return
        }
        net.server = before
        throw failed
    }

    fun forgetServer() {
        close()
        connecting?.cancel()
        local?.stop()
        storage.put("local", null)
        storage.put("server", null)
        net.server = null
        s = fresh(Phase.NoServer)
    }

    /** Nothing of what was open; how it was arranged stays. */
    private fun fresh(phase: Phase): TaskerState {
        base = null
        copied = null
        refused.clear()
        closedClashes = emptyList()
        queueKnown = false
        trashBase = null
        outbox.clear()
        copy.close()
        canvases.clear()
        return TaskerState(
            phase, scope = s.scope, view = View.Notes, planLayout = s.planLayout, hideDone = s.hideDone, projectsFolded = s.projectsFolded, collapsed = folds,
        )
    }

    private var connecting: Job? = null

    /** In the scope of the store: the page that asked is gone as soon as the phase changes, and its scope with it. */
    private suspend fun connect(ended: Boolean = false) {
        // An earlier one that is late must not sign out whoever has signed in meanwhile.
        connecting?.cancel()
        scope.launch { connecting(ended) }.also { connecting = it }.join()
    }

    private suspend fun connecting(ended: Boolean) {
        close()
        sealer.clear()
        s = fresh(Phase.Starting).copy(view = s.view, file = s.file, notice = s.notice, connecting = true)
        val own = try { if (onDevice && s.file == null) startOwn() else null } catch (e: ApiException) {
            s = s.copy(connecting = false, phase = Phase.Unreachable("", e.message.orEmpty()))
            return
        }
        // Without a session nobody has said who this is.
        if (s.file == null && net.server?.let(cookies::loadForRequest).orEmpty().isNotEmpty()) storage.get("user")?.let { recall(it) }
        try {
            own?.let { signInOwn(it) }
            val account = try {
                // A server that does not answer at all must not keep one waiting.
                val me = withTimeoutOrNull(ANSWER_MS) { net.send("GET", "/api/me") } ?: throw ApiException("", 0)
                me.jsonObject["account"].takeIf { it !is JsonNull }
            } catch (e: ApiException) {
                if (e.status != 401) throw e
                null
            }
            if (account == null && s.file == null) {
                val how = json.decodeFromJsonElement(SignUp.serializer(), net.send("GET", "/api/signup"))
                close()
                sealer.clear()
                // What waits stays on the device, for when the same person signs in again.
                s = fresh(Phase.SignedOut(address, how.open, storage.get("email").orEmpty(), ended, how.providers, how.pending)).copy(notice = s.notice)
            } else enter(account?.let { json.decodeFromJsonElement(Account.serializer(), it) })
            s = s.copy(connecting = false)
        } catch (e: ApiException) {
            s = s.copy(connecting = false)
            if (s.boot == null) s = s.copy(phase = Phase.Unreachable(address, if (e.status == 0) "" else e.message.orEmpty()))
            else alone()
            watch()
        }
    }

    private var watching: Job? = null

    /** Asks until the server answers, and then goes on. */
    private fun watch() {
        if (watching?.isActive == true) return
        watching = scope.launch {
            var wait = 2_000L
            do {
                delay(wait)
                wait = (wait * 2).coerceAtMost(30_000)
            } while (runCatching { net.send("GET", "/api/health") }.also { ensureActive() }.isFailure)
            // What follows ends the watching, but not itself.
            watching = null
            if (s.boot == null) retry() else if (!outbox.ready) reload()
        }
    }

    /** The session is over: nothing of the data stays in sight. What waits stays on the device for the same person. */
    private fun ended() {
        if (s.account == null || s.file != null) return
        cookies.clear()
        close()
        s = fresh(Phase.Starting)
        scope.launch { connect(ended = true) }
    }

    /** There is the copy and nothing else for now. As soon as [listen] gets through, everything is loaded. */
    private fun alone() {
        outbox.hold()
        opened?.also { opened = null }?.invoke()
    }

    /** Opens what the device has kept of this person: what was not sent, and if nothing else is there yet, all the rest. */
    private suspend fun recall(user: String) {
        copy.open(net.server.toString(), user)
        val (data, later, queue) = listOf("data", "later", "queue").map { copy.read(it) }
        // Before the data, which is sealed with them.
        copy.readKeys()?.let(sealer::takeKeys)
        class Found(val account: Account, val settings: Settings, val boot: Bootstrap)
        val found = withContext(Dispatchers.Default) {
            runCatching {
                fun open(x: JsonElement): JsonElement { sealer.learn(x); return sealer.open(x) }
                val all = json.parseToJsonElement(data!!).jsonObject
                val boot = json.decodeFromJsonElement(Bootstrap.serializer(), open(all.getValue("boot")))
                val since = later?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }?.takeIf { it["of"] == all["id"] }
                Found(
                    json.decodeFromJsonElement(Account.serializer(), all.getValue("account")), json.decodeFromJsonElement(Settings.serializer(), all.getValue("settings")),
                    since?.let { x -> runCatching { boot.with(open(x.getValue("changes"))) }.getOrNull() } ?: boot,
                )
            }.getOrNull()
        }
        if (copy.user != user) return
        val waited = queue?.let { q -> runCatching { json.parseToJsonElement(q).jsonObject }.getOrNull() }.orEmpty()
        val (no, old) = (waited["changes"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::restored) }.partition { it.refusal != null }
        refused += no
        closedClashes = (waited["clashes"] as? JsonArray).orEmpty()
        // One that cannot be drawn must not keep the app from starting.
        val fine = old.filter { c -> runCatching { (found?.boot ?: Bootstrap()).let { c.over?.invoke(it) } }.isSuccess }
        undone.clear()
        // Before anything is shown, so that what is done from now on comes after it.
        outbox.restore(fine)
        queueKnown = true
        openClashes()
        count()
        if (found == null || s.boot != null) return
        base = found.boot
        fun known(id: String?) = found.boot.projects.any { it.id == id }
        s = s.copy(
            phase = Phase.Open(address), account = found.account, settings = found.settings, locked = sealer.locked,
            scope = s.scope.takeIf(::known) ?: TaskerState.ALL, lastProject = s.scope.takeIf(::known) ?: found.boot.projects.firstOrNull()?.id,
        )
        show()
        listen()
    }

    private fun restored(raw: JsonObject): Change? = runCatching {
        val k = json.decodeFromJsonElement(Kept.serializer(), sealer.open(raw))
        val w = k.works.singleOrNull() as? Work.Back
        (if (w != null) backed(k.title, k.many, w, k.key) else worked(k.title, k.works, k.many, k.key)).also {
            it.raw = raw
            it.restored = true
            it.back = raw.undoUnder("back")
            it.sent = raw.undoUnder("sent")
            it.known = it.sent != null
            it.refusal = (raw["refused"] as? JsonObject)?.let { r -> ApiException(r.text("message"), r.count("status")) }
        }
    }.getOrNull()

    private fun count() {
        // What was written in a page somebody has deleted waits for its return, but there is nothing to be done about it.
        val here = base?.takeIf { copy.unsent.isNotEmpty() || copy.ink.isNotEmpty() }?.let { b -> KINDS.values.flatMapTo(HashSet()) { k -> k.of(b).map { it.id } } }
        s = s.copy(waiting = outbox.changes.count { it.sent == null } + refused.size + copy.unsent.count { here == null || it in here } + copy.ink.count { here == null || it in here })
    }

    /** Refused, and not yet known whether it becomes a question. */
    private val refused = LinkedHashSet<Change>()
    /** Questions about encrypted projects, as long as the key is missing. */
    private var closedClashes: List<JsonElement> = emptyList()
    /** Before that, writing would wipe out what lies there. */
    private var queueKnown = false

    private fun openClashes() {
        val (open, closed) = closedClashes.map { it to sealer.clash(it) }.partition { it.second != null }
        closedClashes = closed.map { it.first }
        s = s.copy(clashes = open.mapNotNull { it.second } + s.clashes)
    }

    /** Writes down what is on its way. Called before anything of it leaves. */
    private fun keepQueue(): Job? {
        count()
        if (!queueKnown) return null
        val now = (refused + outbox.changes).mapNotNull { it.record() }
        val (closed, clashes) = closedClashes to s.clashes
        // One file, so that a change is either in the queue or a question at any moment.
        return copy.write("queue") { obj("changes" to now, "clashes" to closed + clashes.map(sealer::keep)).toString() }
    }

    /** What [copy] has of the data, as far as `data` goes, and the name of that. */
    private var copied: Pair<String, Bootstrap>? = null
    private var copying: Job? = null

    private fun keepData(raw: JsonObject, came: Bootstrap, settings: Settings) {
        val account = s.account ?: return
        if (s.file != null) return
        val id = newKey()
        copied = id to came
        copy.keepKeys(sealer.given)
        copy.write("data") { obj("id" to id, "account" to json.encodeToJsonElement(Account.serializer(), account), "settings" to json.encodeToJsonElement(Settings.serializer(), settings), "boot" to raw).toString() }
    }

    /** What came or was confirmed since; not for each message anew. */
    private fun keepLater() {
        if (copied == null || copying?.isActive == true) return
        copying = scope.launch {
            delay(LATER_MS)
            val (id, then) = copied ?: return@launch
            val now = base ?: return@launch
            copy.write("later") { obj("of" to id, "changes" to sealer.later(then, now)).toString() }
        }
    }

    private suspend fun enter(account: Account?) {
        // Going on would only end in "Your session has ended".
        if (account != null && net.server?.let(cookies::withheld) == true) {
            cookies.clear()
            throw ApiException("This server only allows signing in over https. Use its https address.", 0)
        }
        entering(account)
    }

    private suspend fun entering(account: Account?) = scope.launch {
        if (account != null && s.file == null && copy.user != account.id) {
            // Whatever is open belongs to somebody else.
            if (s.boot != null) {
                close()
                sealer.clear()
                s = fresh(Phase.Starting)
            }
            recall(account.id)
            storage.put("user", account.id)
        }
        s = s.copy(phase = Phase.Open(address), account = account)
        val again = s.boot != null && socket == null && stream == null
        if (!load() && s.boot != null && !outbox.ready) alone()
        if (again) listen()
        outbox.hurry()
        if (account != null) scope.launch { runCatching { loadGithub() } }
        if (account != null) scope.launch { runCatching { loadAgents(true) } }
    }.join()

    private suspend fun account(path: String, body: JsonObject): Account =
        json.decodeFromJsonElement(Account.serializer(), net.send("POST", path, body).jsonObject.getValue("account"))

    suspend fun signIn(email: String, password: String, keep: Boolean) {
        val account = account("/api/login", obj("email" to email, "password" to password, "keepSignedIn" to keep))
        storage.put("email", email)
        enter(account)
    }

    suspend fun signUp(name: String, email: String, password: String) {
        val account = account("/api/signup", obj("name" to name, "email" to email, "password" to password))
        storage.put("email", email)
        enter(account)
    }

    /** Whoever signed in elsewhere ([Phase.SignedOut.pending]) has an account here, and its password proves it. */
    suspend fun connectPending(email: String, password: String, keep: Boolean) {
        val account = account("/api/oauth/connect", obj("email" to email, "password" to password, "keepSignedIn" to keep))
        storage.put("email", email)
        enter(account)
    }

    /** Or is new here. */
    suspend fun createPending() = enter(account("/api/oauth/create", obj()))

    /** Or wants neither. */
    fun cancelPending() {
        (s.phase as? Phase.SignedOut)?.let { s = s.copy(phase = it.copy(pending = null)) }
        scope.launch { runCatching { net.send("POST", "/api/oauth/cancel") } }
    }

    suspend fun resetPassword(token: String, password: String) {
        net.send("POST", "/api/reset", obj("token" to token, "password" to password))
    }

    /** Takes the copy on this device along, with everything that was not sent: ask first if [TaskerState.waiting]. */
    fun signOut() {
        scope.launch {
            // Without a connection the session ends on this device all the same.
            runCatching { net.send("POST", "/api/logout") }
            close()
            outbox.clear()
            copy.drop()
            storage.put("user", null)
            cookies.clear()
            undone.clear()
            s = s.copy(file = null)
            connect()
        }
    }

    fun retry() { scope.launch { connect() } }

    /** A link to this app: `/s/<id>`, `/<project>/<task>` or `web+tasker:…`. False if it is none. */
    fun openLink(link: String): Boolean {
        if (link.startsWith("$OAUTH_LINK?code=")) {
            connected(link.substringAfter("?code="))
            return true
        }
        deepLinkPath(link)?.let { (_, id) ->
            whenOpen { reveal(id) }
            return true
        }
        val url = link.toHttpUrlOrNull() ?: return false
        val path = url.pathSegments.filter { it.isNotEmpty() }
        val root = url.newBuilder().encodedPath("/").query(null).fragment(null).build()
        if (path.size >= 2 && path[0] == "s") {
            scope.launch {
                // One's own projects open as usual, everything else alone.
                val id = path[1]
                if (net.server == root && s.file == null && s.boot?.let { b -> b.projects.any { it.id == id } || b.notes.any { it.id == id } } == true) {
                    reveal(id)
                } else {
                    net.server = root
                    s = s.copy(file = id)
                    connect()
                }
            }
            return true
        }
        if (root != net.server || path.size < 2) return false
        whenOpen { reveal(path.last()) }
        return true
    }

    private var opened: (() -> Unit)? = null
    private fun whenOpen(run: () -> Unit) { if (s.boot != null) run() else opened = run }

    /** Back from something shared by link to one's own projects. */
    fun closeFile() {
        s = s.copy(file = null, view = View.Notes, note = null, selected = null, trail = emptyList(), scope = storage.get("scope") ?: TaskerState.ALL)
        net.server = storage.get("server")?.toHttpUrlOrNull()
        if (net.server == null) {
            close()
            s = fresh(Phase.NoServer)
        } else retry()
    }

    /** The app came back to the front, or the network did. */
    fun hurry() {
        socket?.hurry()
        outbox.hurry()
        if (s.boot != null && !outbox.ready && !s.loading) reload()
        when {
            s.phase is Phase.Unreachable -> retry()
            s.phase is Phase.Open && s.boot == null && !s.loading -> retry()
            stream != null && !s.live -> listen()
        }
    }

    /* ---- Changes of others */

    private var socket: LiveSocket? = null
    private val wrote = MutableStateFlow(0L)
    /** When one last wrote in a live text; for telling the others. */
    val wroteAt: StateFlow<Long> = wrote
    private var stream: Job? = null
    private var reloading: Job? = null

    private fun close() {
        socket?.stop()
        socket = null
        stream?.cancel()
        stream = null
        reloading?.cancel()
        watching?.cancel()
        s = s.copy(live = false)
    }

    private fun listen() {
        val boot = s.boot ?: return
        close()
        if (boot.live) {
            val url = net.url("/live${s.file?.let { "?file=${part(it)}" }.orEmpty()}")
            socket = LiveSocket(client, url, scope, object : LiveListener {
                override fun event(data: JsonObject) = hear(data)
                override fun ready() = connected(true)
                override fun lost() { s = s.copy(live = false) }
                override fun refused() = check()
            }, storage.get("guestName").orEmpty(), wrote, ::sealingFor, copy.takeIf { s.file == null && it.user != null }, ::textless)
        } else {
            var again = false
            stream = scope.launch {
                Events(net, s.file).run(
                    ready = { scope.launch { connected(again); again = true } },
                    event = { scope.launch { (it as? JsonObject)?.let(::hear) } },
                    lost = { status -> scope.launch { s = s.copy(live = false); if (status == 401) ended() } },
                )
            }
        }
    }

    /** The rooms of projects and canvases hold no text, only people. */
    private fun textless(id: String): Boolean = s.boot?.run { projects.any { it.id == id } || notes.any { it.id == id && it.isCanvas } } == true

    /** Whether a document is encrypted, and with what. */
    private fun sealingFor(id: String): LiveKey {
        val project = sealer.projectOf(id)?.takeUnless { textless(id) } ?: return LiveKey.None
        return LiveKey.Of(LiveSealing(project, sealer.keyOf(project) ?: return LiveKey.Locked, id, sealer.words.removed))
    }

    private fun connected(missed: Boolean) {
        s = s.copy(live = true)
        outbox.hurry()
        if (missed || !outbox.ready) reload()
        if (missed && s.account != null) scope.launch { runCatching { loadAgents() } }
    }

    /** Only an ended session needs the person; everything else passes. */
    private fun check() {
        if (s.account == null) return
        scope.launch {
            val status = try { net.send("GET", "/api/settings"); 200 } catch (e: ApiException) { e.status }
            if (status == 401) ended()
        }
    }

    private fun hear(envelope: JsonObject) {
        if (envelope["origin"]?.jsonPrimitive?.contentOrNull == net.clientId) return
        val came = envelope["event"] as? JsonObject ?: return
        sealer.learn(came)
        val e = if (sealer.any) sealer.open(came).jsonObject else came
        val boot = base ?: return
        fun text(key: String) = (e[key] as? JsonPrimitive)?.contentOrNull.orEmpty()
        val kind = KINDS[text("kind")]
        when (text("type")) {
            "upsert" -> if (kind != null) {
                know(kind.put(boot, kind.read(e.getValue("object"))))
                // A project made elsewhere: only loading says what one may do in it.
                if (text("kind") == "project" && (e["object"] as? JsonObject)?.get("id")?.jsonPrimitive?.content !in boot.access) reloadSoon()
            }
            "delete" -> if (kind != null) {
                val id = text("id")
                know(kind.drop(boot, id))
                if (s.note == id) s = s.copy(note = null)
            }
            "settings" -> s = s.copy(settings = json.decodeFromJsonElement(Settings.serializer(), e.getValue("settings")))
            "addons" -> know(boot.copy(addons = e["addons"]!!.jsonArray.map { json.decodeFromJsonElement(AddonPresence.serializer(), it) }))
            "godot" -> s = s.copy(refines = s.refines + (text("taskId") to (text("state") to text("message").ifEmpty { null })))
            "agents" -> scope.launch { runCatching { loadAgents() } }
            "canvas" -> canvases[text("noteId")]?.heard((e["items"] as? JsonArray)?.let { json.decodeFromJsonElement(ListSerializer(CanvasRow.serializer()), it) })
            "access", "dwell", "reload", "drawings" -> {
                peopleAsked.clear()
                reloadSoon()
            }
        }
    }

    private fun reloadSoon() {
        reloading?.cancel()
        reloading = scope.launch {
            delay(RELOAD_MS)
            load()
        }
    }

    /* ---- Loading */

    fun reload() { scope.launch { load() } }

    private var asked = 0
    private var shown = 0

    /** What the server last said. What one sees is this with everything laid over it that is still on its way. */
    private var base: Bootstrap? = null
    private var trashBase: TrashList? = null
    /** Counts what [overlaid] depends on. */
    private var laid = 0

    private fun Bootstrap.overlaid(): Bootstrap = outbox.changes.fold(this) { b, c -> c.over?.invoke(b) ?: b }

    private fun know(now: Bootstrap) {
        base = now
        show()
        keepLater()
    }

    private fun show() {
        laid++
        base?.overlaid()?.let { if (it !== s.boot) s = s.withBoot(it) }
        s = s.copy(trash = trashBase?.let { outbox.changes.fold(it) { l, c -> c.overTrash?.invoke(l) ?: l } })
    }

    /** The ids in changes, to find out whether they are about an encrypted project. */
    private fun aboutOf(changes: List<Change>): Array<String?> = changes.flatMap { it.works }.flatMap { w ->
        when (w) {
            is Work.Create -> w.input.values.map { (it as? JsonPrimitive)?.contentOrNull }
            is Work.Edit -> listOf(w.id)
            is Work.Place -> w.ids
            is Work.Steps -> w.steps.map { (it["id"] as? JsonPrimitive)?.contentOrNull }
            else -> emptyList()
        }
    }.toTypedArray()
    /** Something in the queue had to wait since it was last empty. */
    private var heldBack = false

    private val outbox: Outbox = Outbox(
        scope, { show(); keepQueue() },
        refused = { change, e ->
            undone.removeAll { it is Back.Of && it.change === change }
            count("sync_failed", mapOf("status" to e.status), *aboutOf(listOf(change)))
            scope.launch(start = CoroutineStart.UNDISPATCHED) { sortOut(change, e) }
        },
        held = { e ->
            heldBack = true
            if (e.status == 401 && s.account != null) ended()
            else say(Notice.Text.Waiting, undo = s.notice?.undo == true)
        },
        settle = { done ->
            if (heldBack) count("offline_replayed", mapOf("count" to done.size), *aboutOf(done))
            heldBack = false
            when {
                // A load that is on its way may not know of them yet.
                done.all { it.known } && !s.loading -> true
                s.loading || done.any { it.reload } -> load()
                else -> try { loadTrash(); true } catch (_: ApiException) { false }
            }
        },
        keep = { keepQueue()?.join() },
    )

    private suspend fun sortOut(change: Change, e: ApiException) {
        change.refusal = e
        refused += change
        val asked = asks(change, e)
        // Otherwise somebody else is signed in by now, or it was read from the device anew.
        if (!refused.remove(change)) return
        if (!asked) takenBack(change, e)
        keepQueue()
    }

    private fun takenBack(change: Change, e: ApiException) {
        val why: Any = if (e.message == CLASH) Notice.Text.SameElsewhere else e.message.orEmpty()
        if (change.many == 1) say(Notice.Text.TakenBack, change.title, why) else say(Notice.Text.TakenBackMany, change.many, why)
        // A part of it may have been done.
        reload()
    }

    /* ---- Two versions that do not fit together */

    /** One after another, so that what builds on a refused change finds its question. */
    private val sorting = Mutex()

    /** Asks about what was refused because of what somebody else did. False if that was not the reason. */
    private suspend fun asks(change: Change, e: ApiException): Boolean {
        if (change.works.isEmpty() || change.works.any { it is Work.Back } || e.status !in setOf(400, 403, 404, 409)) return false
        return sorting.withLock {
            // The change is out of the queue: until the server has said how things are there, it only lives here.
            var trash: List<TrashEntry>? = null
            while (trash == null) {
                // Whoever may not see the trash cannot bring anything back.
                trash = try { if (load()) net.get<TrashList>("/api/trash").entries else null } catch (x: ApiException) { if (x.status in 400..499 && x.status != 401 && x.status != 429) emptyList() else null }
                if (change !in refused) return@withLock true
                if (trash == null) delay(ASK_AGAIN_MS)
            }
            val sorted = sortOut(base ?: return@withLock true, change.works, change.title, trash)
            if (sorted.clashes.isEmpty() && e.message != CLASH) return@withLock false
            // Each for itself: what is refused again does not hold up the others.
            sorted.rest.map { worked(change.title, listOf(it)) }.filter(::keepable).forEach(outbox::add)
            sorted.clashes.forEach(::ask)
            // It could not be restored, for example because its project is in the trash, too.
            if (e.status == 400) say(Notice.Text.Failed, e.message.orEmpty())
            true
        }
    }

    private fun ask(clash: Clash) { s = s.copy(clashes = s.clashes.with(clash), clashesLater = false); keepQueue() }

    /** Puts the questions off, or takes them up again. */
    fun clashesLater(later: Boolean) { s = s.copy(clashesLater = later) }

    /** Goes through the queue like any other change. [other]: what was not kept, in words; it can still be copied. */
    fun answer(clash: Clash, answer: Answer, other: String = "") {
        val boot = s.boot ?: return
        if (clash !in s.clashes) return
        s = s.copy(clashes = s.clashes - clash)
        val works = answered(boot, clash, answer)
        when {
            works.isEmpty() -> remember { ask(clash) }
            clash.gone -> return queue(worked(clash.title, works), false, Notice.Text.TrashRestored, clash.title)
            else -> queue(worked(clash.title, works), true)
        }
        keepQueue()
        s = s.copy(notice = Notice(Notice.Text.Decided, copy = other.ifEmpty { null }), canUndo = undone.isNotEmpty())
    }

    private suspend fun performed(works: List<Work>, key: String): Performed =
        perform(works, key, net, { base }) { change -> base?.let { know(change(it)) } }.also { it.lost.forEach(::ask) }

    /** Shows it at once and sends it when its turn comes. [undoable]: "Undo" takes it back. */
    private fun queue(change: Change, undoable: Boolean) {
        if (!keepable(change)) return
        countChange(change)
        val before = base?.overlaid()
        val trash = s.trash
        outbox.add(change)
        val after = s.boot
        if (undoable) remember(Back.Of(change, after, if (change.over == null || after == null) emptyList() else before?.lostIn(after).orEmpty(), trash?.entries.orEmpty() - s.trash?.entries.orEmpty().toSet()))
    }

    /** `item_changed`, one event per kind of thing done, with how many. Creating is `item_created`. */
    private fun countChange(change: Change) {
        val done = change.works.flatMap { w ->
            when (w) {
                is Work.Edit -> listOf(changeProps("edit", w.kind, w.changes) to 1)
                is Work.Steps -> w.steps.map { changeProps((it["op"] as JsonPrimitive).content, (it["kind"] as? JsonPrimitive)?.contentOrNull, it["changes"] as? JsonObject) to 1 }
                is Work.Place -> listOf(changeProps("move", "task", null) to w.ids.size)
                is Work.Restore -> listOf(changeProps("restore", null, null) to 1)
                is Work.Empty -> listOf(changeProps("empty_trash", null, null) to w.trashIds.size)
                else -> emptyList()
            }
        }
        done.groupBy({ it.first }, { it.second }).forEach { (props, counts) ->
            count("item_changed", props + mapOf("count" to counts.sum(), "view" to s.view.id), *aboutOf(listOf(change)))
        }
    }

    /** Of an encrypted project this device has no key for, only what is not text can be changed. */
    private fun keepable(change: Change): Boolean = try {
        change.raw = sealer.keep(change)
        true
    } catch (e: ApiException) {
        fail(e)
        false
    }

    private fun queue(change: Change, undoable: Boolean, text: Notice.Text, vararg args: Any) {
        queue(change, undoable)
        if (change.raw != null) say(text, *args, undo = undoable)
    }

    /** A change made of works; [then] hears how it went. */
    private fun worked(title: String, works: List<Work>, many: Int = 1, key: String = newKey(), then: Change.(Performed) -> Unit = {}): Change {
        val out = fromTrash(works)
        return Change(
            title, many,
            over = if (works.all { it is Work.Restore || it is Work.Empty }) null else { b -> works.fold(b, ::draw) },
            overTrash = if (out.isEmpty()) null else { l -> l.copy(entries = l.entries.filter { it.id !in out }) },
            fineIfGone = works.all { w -> w !is Work.Create && w !is Work.Edit && w !is Work.Place && (w !is Work.Steps || w.steps.all { it["op"]?.jsonPrimitive?.content == "trash" }) },
            works = works, key = key,
        ) {
            val done = performed(works, key)
            // The trash is not part of what the answers tell. And the answer to a second try may be older than what one knows.
            known = !done.reload && over != null && !restored
            reload = reload || done.reload
            then(done)
            done.undo
        }
    }

    /** Takes back what was sent or is on its way. [after]: how things looked with it. */
    private fun backed(title: String, many: Int, w: Work.Back, key: String = newKey(), after: Bootstrap? = null): Change = Change(
        title, many,
        over = if (w.trash) null else { b -> draw(b, w) },
        overTrash = { l -> l.copy(entries = (l.entries + w.entries).distinctBy { it.id }.sortedByDescending { it.deletedAt }) },
        fineIfGone = false, works = listOf(w), key = key,
    ) {
        // Only what still is as that change left it may go back. It is done by now: this one comes after it.
        val steps = back ?: origin?.sent.orEmpty()
        if (steps.isNotEmpty()) performed(listOf(after?.let { stepsOf(it, steps) } ?: Work.Steps(steps, emptyList())), key)
        emptyList()
    }

    /** Creates something and answers with its id at once. */
    private fun make(kind: String, input: JsonObject): Work.Create {
        count("item_created", mapOf("kind" to kind, "view" to s.view.id) + picked(input), *input.values.map { (it as? JsonPrimitive)?.contentOrNull }.toTypedArray())
        return Work.Create(kind, JsonObject(input + ("id" to JsonPrimitive(ownId(kind)))))
    }

    private fun nameOf(input: JsonObject): String = listOf("title", "name", "term").firstNotNullOfOrNull { (input[it] as? JsonPrimitive)?.contentOrNull?.ifEmpty { null } }.orEmpty()

    /** Several steps as one change. */
    private fun run(steps: List<JsonObject>, text: Notice.Text, vararg args: Any) {
        val boot = s.boot ?: return
        if (steps.isEmpty()) return
        val first = steps[0]
        val title = first["id"]?.jsonPrimitive?.content?.let { title(first["kind"]?.jsonPrimitive?.content ?: "task", it) }.orEmpty()
        queue(worked(title, listOf(stepsOf(boot, steps))), true, text, *args)
    }

    private fun takeBack(back: Back.Of) {
        count("item_changed", mapOf("action" to "undo", "count" to 1, "view" to s.view.id), *aboutOf(listOf(back.change)))
        val change = back.change
        if (!outbox.cancel(change)) {
            val made = change.works.filterIsInstance<Work.Create>().map { it.kind to it.id }
            val taken = backed(change.title, change.many, Work.Back(made, back.lost, back.entries, change.over == null), after = back.after)
            taken.origin = change
            if (!keepable(taken)) return
            outbox.add(taken)
        }
        say(Notice.Text.Undone)
    }

    /** False if it did not work; that has been said then. */
    private suspend fun load(): Boolean {
        val mine = ++asked
        s = s.copy(loading = true)
        try {
            val file = s.file
            var raw: JsonObject? = null
            val (came, settings) = coroutineScope {
                val b = async { net.decode(Bootstrap.serializer(), net.send("GET", "/api/bootstrap${file?.let { "?file=${part(it)}" }.orEmpty()}", raw = { raw = it })) }
                val g = async { if (s.account == null) s.settings else net.get<Settings>("/api/settings") }
                b.await() to g.await()
            }
            // An answer to a later question is already there.
            if (mine < shown) return true
            shown = mine
            base = came
            raw?.let { keepData(it, came, settings) }
            // Only now are the keys there that open what was kept.
            if (!outbox.ready && sealer.any) outbox.restore(outbox.changes.filter { it.restored }.mapNotNull { c -> c.record()?.let(::restored) })
            var boot: Bootstrap
            var ws: Workspace
            do {
                val at = laid
                boot = (base ?: return false).overlaid()
                ws = withContext(Dispatchers.Default) { Workspace(boot) }
            } while (laid != at)
            fun known(id: String?) = boot.projects.any { it.id == id }
            val first = s.boot == null
            // By a link: the sub-project one is in, else the one the link leads to; for a page its project.
            val scope = if (file != null) s.scope.takeIf { !first && known(it) } ?: file.takeIf(::known) ?: boot.projects.firstOrNull()?.id ?: TaskerState.ALL
                else s.scope.takeIf(::known) ?: TaskerState.ALL
            val live = s.boot?.live
            s = s.copy(
                locked = sealer.locked, boot = boot, ws = ws, settings = settings, error = null, scope = scope,
                lastProject = scope.takeIf { it != TaskerState.ALL } ?: s.lastProject?.takeIf(::known) ?: boot.projects.firstOrNull()?.id,
                multi = s.multi.filterTo(HashSet()) { ws.task(it) != null },
                note = (s.note ?: file.takeIf { first })?.takeIf { id -> boot.notes.any { it.id == id } },
            )
            // Before anything here waits: the screens join their rooms as soon as there is something to show.
            if (first || live != boot.live) listen()
            openClashes()
            outbox.go()
            for (c in refused.toList()) if (c.restored && !c.started) {
                c.started = true
                val again = c.record()?.let(::restored) ?: c
                refused.remove(c)
                again.started = true
                refused += again
                this.scope.launch { sortOut(again, again.refusal ?: return@launch) }
            }
            socket?.deliver(copy.unsent.toList())
            canvasesAgain()
            opened?.also { opened = null }?.invoke()
            if (s.view == View.Archive) loadArchive(false)
            if (s.view == View.Trash || s.trash != null) loadTrash()
            if (s.view == View.Images || s.images != null) loadImages()
            return true
        } catch (e: ApiException) {
            if (e.status == 401 && s.account != null && s.file == null) {
                ended()
                return false
            }
            // A link that was taken back: nothing of it stays on the screen.
            if (s.file != null && s.boot != null && (e.status == 401 || e.status == 404)) {
                base = null
                s = s.copy(boot = null, ws = null, note = null, selected = null, images = null, archive = null, error = e.message.orEmpty())
            }
            if (s.boot == null) s = if (e.status == 0) s.copy(phase = Phase.Unreachable(address, "")) else s.copy(error = e.message.orEmpty())
            // Below 300: something in between has answered, such as the sign-in page of a public network.
            if (!outbox.ready && (e.status < 300 || e.status >= 500)) watch()
            return false
        } finally {
            if (mine == asked) s = s.copy(loading = false)
        }
    }

    /* ---- Looking around */

    private var folds: Map<String, Boolean> = emptyMap()

    fun setScope(projectId: String) {
        if (s.file == null) storage.put("scope", projectId)
        val stays = s.view != View.Notes && s.copy(scope = projectId).inView(s.boot?.notes?.find { it.id == s.note }?.projectId)
        s = s.copy(
            scope = projectId, lastProject = projectId.takeIf { it != TaskerState.ALL } ?: s.lastProject,
            note = s.note.takeIf { stays }, selected = null, multi = emptySet(), archive = null, trail = emptyList(),
        )
        if (s.view == View.Archive) quietly { loadArchive(false) }
    }

    fun setView(view: View) {
        storage.put("view", view.name)
        s = s.copy(view = view, note = s.note.takeIf { view != View.Notes }, multi = emptySet(), trail = emptyList())
        fill(view)
    }

    private fun fill(view: View) {
        quietly {
            when (view) {
                View.Archive -> loadArchive(false)
                View.Trash -> loadTrash()
                View.Images -> loadImages()
                else -> {}
            }
        }
    }

    /** While filtering, folding is for the moment only. */
    fun setFilter(filter: OutlineFilter) { s = s.copy(filter = filter, collapsed = if (filter.any) emptyMap() else folds) }

    fun setLayout(layout: Layout) {
        storage.put("layout", layout.name)
        s = s.copy(planLayout = layout)
    }

    fun setHideDone(hide: Boolean) {
        storage.put("hideDone", "1".takeIf { hide })
        s = s.copy(hideDone = hide)
    }

    fun setProjectsFolded(folded: Boolean) {
        storage.put("projectsFolded", "1".takeIf { folded })
        s = s.copy(projectsFolded = folded)
    }

    fun setCollapsed(id: String, collapsed: Boolean) = fold(mapOf(id to collapsed))

    private fun fold(changes: Map<String, Boolean>) {
        if (!s.filter.any) {
            folds = folds + changes
            storage.put("collapsed", json.encodeToString(FOLDS, folds))
        }
        s = s.copy(collapsed = s.collapsed + changes)
    }

    /** Chosen from a list, or closed: a new beginning. What leads on from something open goes through [step]. */
    fun select(id: String?) { s = s.copy(selected = id, trail = emptyList()) }
    fun openNote(id: String?) { if (id == null) s = s.copy(note = null, trail = emptyList()) else reveal(id) }

    /** Goes on from where one is, so that [back] returns to it. */
    fun step(go: () -> Unit) {
        val from = s.spot
        val trail = s.trail
        go()
        s = s.copy(trail = if (s.spot == from) trail else (trail + from).takeLast(50))
    }

    /** Whether a task can stand beside a page. A screen that has no room for both says so: a page then takes the task's place. */
    var sideBySide = true

    /** Where [back] would lead, without going there; null if there is no place before. What has been deleted since is passed over. */
    fun peek(): TaskerState? {
        val boot = s.boot ?: return null
        val ws = s.ws ?: return null
        val at = s.trail.indexOfLast { p ->
            p != s.spot && (p.scope == TaskerState.ALL || ws.project(p.scope) != null) && (p.note == null || boot.notes.any { it.id == p.note }) &&
                (p.selected == null || p.view == View.Archive || ws.item(p.selected) != null || ws.release(p.selected) != null)
        }
        if (at < 0) return null
        val to = s.trail[at]
        return s.copy(
            view = to.view, scope = to.scope, note = to.note, selected = to.selected, trail = s.trail.take(at),
            lastProject = to.scope.takeIf { it != TaskerState.ALL } ?: s.lastProject, archive = s.archive.takeIf { to.scope == s.scope }, multi = emptySet(),
        )
    }

    /** To the place before. False if there is none. */
    fun back(): Boolean {
        val to = peek() ?: run { s = s.copy(trail = emptyList()); return false }
        if (s.file == null) storage.put("scope", to.scope)
        storage.put("view", to.view.name)
        val moved = to.view != s.view || to.scope != s.scope
        s = to
        if (moved) fill(to.view)
        return true
    }

    /** Goes to where a task, milestone, release or page stands, as `reveal` in the store. */
    fun reveal(id: String) = step { show(id) }

    private fun show(id: String) {
        val boot = s.boot ?: return
        val ws = s.ws ?: return
        fun into(projectId: String) { if (!s.inView(projectId)) setScope(projectId) }

        val path = notePath(boot.notes, id)
        path.lastOrNull()?.let { note ->
            into(note.projectId)
            fold((path.dropLast(1).map { it.id } + notePath(boot.projects, note.projectId).map { it.id }).associateWith { false })
            // Beside the plan a page opens where it is; elsewhere it leads to the overview.
            val view = if (s.view in PANE_VIEWS) s.view else View.Notes
            s = s.copy(note = id, view = view, selected = s.selected.takeIf { s.view == View.Notes && sideBySide }, multi = emptySet())
            return
        }
        ws.project(id)?.let { return setScope(id) }
        ws.release(id)?.let { r ->
            into(r.projectId)
            s = s.copy(view = View.Plan, selected = id)
            return
        }
        val x = ws.item(id)
        x?.let { into(it.projectId) }
        if (x == null || x is Milestone && x.isArchived() || x is Task && !ws.isActive(x)) {
            s = s.copy(view = View.Archive, archiveQuery = "", selected = id)
            quietly { loadArchive(false) }
            return
        }
        val above = when (x) {
            is Milestone -> listOf(x.id)
            is Task -> ws.root(x).let { root ->
                ws.ancestors(x).map { it.id } + listOfNotNull(root.milestoneId ?: root.groupId ?: unsortedId(root.projectId).takeIf { !root.doc })
            }
        }
        if (x is Task && s.filter.any && !visibility(ws, s.filter)(x)) setFilter(OutlineFilter())
        fold(above.associateWith { false })
        s = s.copy(
            view = when {
                x is Task && ws.isDoc(x) -> View.Design
                x is Milestone && x.planned && s.view == View.Timeline -> View.Timeline
                else -> View.Plan
            },
            selected = id,
        )
    }

    fun dismissNotice() { s = s.copy(notice = null) }

    fun toggleMulti(id: String) { if (s.ws?.task(id) != null) s = s.copy(multi = if (id in s.multi) s.multi - id else s.multi + id) }
    fun setMulti(ids: Set<String>) { s = s.copy(multi = ids.filterTo(HashSet()) { s.ws?.task(it) != null }) }

    /* ---- Saying and undoing */

    private sealed interface Back {
        class Steps(var steps: List<JsonObject>) : Back {
            /** The versions the change was made on. */
            val before: Map<JsonElement?, Int> = steps.filter { "version" in it }.groupBy { it["id"] }.mapValues { (_, list) -> list.minOf { it["version"]!!.jsonPrimitive.int } - 1 }
        }
        class Run(val run: suspend () -> Unit) : Back
        /** Went through the queue; [after] is how things looked with it, [lost] and [entries] are what it took out of sight. */
        class Of(val change: Change, val after: Bootstrap?, val lost: List<Lost>, val entries: List<TrashEntry>) : Back
    }
    private val undone = ArrayDeque<Back>()

    private fun say(text: Notice.Text, vararg args: Any, undo: Boolean = false, link: String? = null) {
        s = s.copy(notice = Notice(text, args.toList(), undo, link), canUndo = undone.isNotEmpty())
    }

    private fun fail(e: ApiException, stale: Notice.Text = Notice.Text.Stale) = when {
        e.status == 0 -> say(Notice.Text.NoConnection)
        e.status == 401 && s.account != null -> ended()
        e.status == 409 -> say(stale)
        else -> say(Notice.Text.Failed, e.message.orEmpty())
    }

    private fun quietly(what: suspend () -> Unit) { scope.launch { try { what() } catch (e: ApiException) { fail(e) } } }

    /** Does something and says why not; what somebody else changed is loaded then. */
    private fun act(what: suspend () -> Unit) {
        scope.launch {
            try {
                what()
            } catch (e: ApiException) {
                if (e.status != 0) load()
                fail(e)
            }
        }
    }

    private fun remember(run: suspend () -> Unit) = remember(Back.Run(run))
    private fun remember(steps: List<JsonElement>) { if (steps.isNotEmpty()) remember(Back.Steps(steps.map { it.jsonObject })) }
    private fun remember(back: Back) {
        undone.addLast(back)
        if (undone.size > UNDO_DEPTH) undone.removeFirst()
        s = s.copy(canUndo = true)
    }

    private suspend fun takeBack(back: Back.Steps) {
        val done = net.send("POST", "/api/steps", obj("steps" to back.steps)).undoSteps().map { it.jsonObject }
        // Undoing makes a new version of an old state: the entries before go on from there.
        for (new in done) {
            val before = back.before[new["id"]] ?: continue
            val version = new["version"] ?: continue
            for (entry in undone) if (entry is Back.Steps) entry.steps = entry.steps.map {
                if (it["id"] == new["id"] && "version" in it && it.count("version") == before) JsonObject(it + ("version" to version)) else it
            }
        }
    }

    private fun JsonElement.undoSteps(): List<JsonElement> = jsonObject["undo"]?.jsonArray.orEmpty()
    private fun JsonElement.count(key: String = "count"): Int = jsonObject[key]?.jsonPrimitive?.intOrNull ?: 0
    private fun JsonElement.text(key: String): String = (jsonObject[key] as? JsonPrimitive)?.contentOrNull.orEmpty()

    fun undo() {
        val back = undone.removeLastOrNull() ?: return say(Notice.Text.NothingToUndo)
        if (back is Back.Of) return takeBack(back)
        scope.launch {
            outbox.flushed()
            try {
                when (back) {
                    is Back.Steps -> takeBack(back)
                    is Back.Run -> back.run()
                    is Back.Of -> {}
                }
                load()
                say(Notice.Text.Undone)
            } catch (e: ApiException) {
                // Without a connection it can still be undone later.
                if (e.status == 0) undone.addLast(back) else load()
                fail(e, Notice.Text.UndoStale)
            }
        }
    }

    /* ---- Changing things */

    /** Shown at once, taken back if the server refuses. `kind` as in `/api/kind/<kind>`. */
    fun patch(kind: String, id: String, changes: Map<String, JsonElement>) {
        val boot = s.boot ?: return
        if (KINDS.getValue(kind).find(boot, id) == null) {
            // Not in the active stock: maybe in the archive the inspector shows.
            scope.launch(start = CoroutineStart.UNDISPATCHED) { changeArchived(kind, id, changes) }
        } else queue(worked(title(kind, id), listOf(editOf(boot, kind, id, changes))), true)
    }

    private suspend fun changeArchived(kindName: String, id: String, changes: Map<String, JsonElement>): Boolean {
        val kind = KINDS.getValue(kindName)
        fun put(x: Entity) {
            val page = s.archive ?: return
            s = s.copy(archive = when (x) {
                is Task -> page.copy(tasks = page.tasks.map { if (it.id == x.id) x else it })
                is Milestone -> page.copy(milestones = page.milestones.map { if (it.id == x.id) x else it })
                else -> page
            })
        }
        val page = s.archive ?: return false
        val current: Item = page.tasks.find { it.id == id } ?: page.milestones.find { it.id == id } ?: return false
        put(kind.changed(current, changes))
        return try {
            val updated = kind.read(net.send("PATCH", "/api/kind/$kindName/${part(id)}", obj("version" to current.version, "changes" to JsonObject(changes))))
            put(updated)
            val old = kind.fields(current)
            remember(listOf(step("patch", "kind" to kindName, "id" to id, "version" to updated.version, "changes" to JsonObject(changes.keys.associateWith { old[it] ?: JsonNull }))))
            true
        } catch (e: ApiException) {
            put(e.current?.takeIf { e.status == 409 }?.let { runCatching { kind.read(it) }.getOrNull() } ?: current)
            fail(e, Notice.Text.StaleReloaded)
            false
        }
    }

    /** Creates something and answers with its id, before the server knows it. */
    fun create(kind: String, input: JsonObject): String {
        val made = make(kind, input)
        queue(worked(nameOf(input), listOf(made)), false)
        return made.id
    }

    fun addTask(title: String, place: Place, extra: JsonObject = JsonObject(emptyMap())): String {
        val target = place.fields() - setOf("index", "releaseId") - if (place.doc) emptySet() else setOf("doc")
        val project = place.projectId ?: s.ws?.task(place.parentId)?.projectId ?: s.ws?.milestone(place.milestoneId)?.projectId ?: projectFor(true)
        val made = make("task", JsonObject(obj("title" to title, "projectId" to project) + target.filterValues { it !is JsonNull } + extra))
        val boot = s.boot
        // Creating puts it last; a certain place or a release takes a second step.
        val put = if (boot == null || place.index == null && place.releaseId == null) null else {
            val there = JsonObject(place.fields() - if (place.doc) emptySet() else setOf("doc"))
            stepsOf(draw(boot, made), listOf(step("move", "id" to made.id, "version" to 1, "target" to there)))
        }
        listOfNotNull(place.parentId, place.milestoneId, place.groupId).takeIf { it.isNotEmpty() }?.let { up -> fold(up.associateWith { false }) }
        queue(worked(title, listOfNotNull(made, put)), false)
        return made.id
    }

    /** Where something new goes: the chosen project, or the last one that takes it. */
    fun projectFor(tasks: Boolean): String? {
        val current = if (s.scope == TaskerState.ALL) s.lastProject ?: s.boot?.projects?.firstOrNull()?.id else s.scope
        if (s.scope != TaskerState.ALL) return current
        val fits = s.boot?.projects.orEmpty().filter { it.mode == ProjectMode.Both || it.mode == if (tasks) ProjectMode.Tasks else ProjectMode.Notes }
            .filter { s.mayEdit(it.id) }
        return (fits.find { it.id == current } ?: fits.firstOrNull())?.id ?: current
    }

    fun addProject(name: String, mode: ProjectMode, parentId: String? = null, noteTypes: NoteTypes = NoteTypes.Both): String {
        val id = create("project", obj("name" to name, "mode" to mode.name.lowercase(), "noteTypes" to noteTypes.name.lowercase(), "parentId" to parentId))
        if (parentId != null) setCollapsed(parentId, false)
        setScope(id)
        setView(if (mode == ProjectMode.Notes) View.Notes else View.Plan)
        say(Notice.Text.ProjectCreated, name)
        return id
    }

    fun addNote(projectId: String, parentId: String? = null, title: String = "", desc: String = "", open: Boolean = true, canvas: Boolean = false, job: String = "", icon: String = ""): String {
        val kind = if (canvas) arrayOf("type" to "canvas", "icon" to "🖌️") else listOf("job" to job, "icon" to icon).filter { it.second.isNotEmpty() }.toTypedArray()
        val id = create("note", obj("projectId" to projectId, "parentId" to parentId, "title" to title, "desc" to desc, *kind))
        if (open) reveal(id)
        return id
    }

    /** The task once the server has given it its number, however long that takes; for what goes into a text. */
    suspend fun numbered(id: String): Task? {
        outbox.flushed(true)
        return s.ws?.task(id)?.takeIf { it.ref != 0 }
    }

    private fun Place.fields(): JsonObject = JsonObject(buildMap {
        projectId?.let { put("projectId", JsonPrimitive(it)) }
        for ((k, v) in listOf("parentId" to parentId, "milestoneId" to milestoneId, "groupId" to groupId)) put(k, toJson(v))
        releaseId?.let { put("releaseId", JsonPrimitive(it)) }
        put("doc", JsonPrimitive(doc))
        index?.let { put("index", JsonPrimitive(max(0, it))) }
    })

    private fun moveTo(id: String, target: JsonObject) {
        val boot = s.boot ?: return
        val t = s.ws?.task(id) ?: return
        queue(worked(t.title, listOf(stepsOf(boot, listOf(step("move", "id" to id, "version" to t.version, "target" to target))))), true)
    }

    fun move(id: String, place: Place) {
        val t = s.ws?.task(id) ?: return
        // Out of everything also means out of the release.
        val loose = place.parentId == null && place.milestoneId == null && place.groupId == null && !place.doc && place.releaseId == null
        if (loose && isLooseRoot(t) && t.releaseId == null && place.index == null && (place.projectId ?: t.projectId) == t.projectId) return say(Notice.Text.AlreadyUnsorted)
        moveTo(id, JsonObject(place.fields() + if (loose) obj("releaseId" to null) else emptyMap()))
        val ws = s.ws ?: return
        val into = ws.task(place.parentId)?.title ?: ws.milestone(place.milestoneId)?.title ?: ws.group(place.groupId)?.title ?: ws.release(place.releaseId)?.let(::releaseLabel)
        when {
            into != null -> say(Notice.Text.MovedTo, into, undo = true)
            loose -> say(Notice.Text.NowUnsorted, t.title, undo = true)
            else -> say(Notice.Text.Moved, undo = true)
        }
    }

    /** Puts a task where it was dragged to; see [taskDrop]. */
    fun dropTask(id: String, drop: TaskDrop) {
        moveTo(id, drop.target)
        say(Notice.Text.Moved, undo = true)
    }

    fun dropNote(id: String, targetId: String, where: NoteDrop) {
        val place = noteDrop(s.boot?.notes.orEmpty(), id, targetId, where) ?: return
        if (where == NoteDrop.Into) setCollapsed(targetId, false)
        patch("note", id, mapOf("parentId" to toJson(place.parentId), "order" to JsonPrimitive(place.order)))
        say(Notice.Text.Moved, undo = true)
    }

    fun dropProject(id: String, targetId: String, where: NoteDrop) {
        val own = s.ws?.projects.orEmpty().filter { s.owns(it.id) }
        if (where == NoteDrop.Into) setCollapsed(targetId, false)
        run(projectDrop(own, id, targetId, where).mapNotNull { c ->
            val p = own.find { it.id == c.id } ?: return@mapNotNull null
            step("patch", "kind" to "project", "id" to p.id, "version" to p.version, "changes" to obj(*c.changes.toList().toTypedArray()))
        }, Notice.Text.Moved)
    }

    /** What stands beside it, in order. */
    private fun beside(id: String): List<Entity> {
        val ws = s.ws ?: return emptyList()
        ws.task(id)?.let { return siblings(ws, it) }
        ws.milestone(id)?.let { return if (it.planned) plannedMilestones(ws, it.projectId) else draftMilestones(ws, it.projectId) }
        ws.group(id)?.let { return groupsOf(ws, it.projectId) }
        ws.release(id)?.let { return activeReleases(ws, it.projectId) }
        ws.project(id)?.let { p ->
            val own = ws.projects.filter { s.owns(it.id) }
            fun above(x: Project) = x.parentId?.takeIf { up -> own.any { it.id == up } }
            return own.filter { above(it) == above(p) }.sortedBy { it.order }
        }
        val note = ws.notes.find { it.id == id } ?: return emptyList()
        return ws.notes.filter { it.parentId == note.parentId && it.projectId == note.projectId }.sortedWith(compareBy(Note::order).thenBy(idOrder, Note::id))
    }

    /** One place up (-1) or down (1) among its siblings: task, milestone, group, release, project or note. */
    fun moveBy(id: String, by: Int) {
        val list = beside(id)
        val i = list.indexOfFirst { it.id == id }
        val other = list.getOrNull(i + by) ?: return
        when (val x = list[i]) {
            is Task -> {
                moveTo(id, obj("parentId" to x.parentId, "milestoneId" to x.milestoneId, "groupId" to x.groupId, "doc" to x.doc, "index" to i + by))
                say(Notice.Text.Moved, undo = true)
            }
            is Note -> placeNote(s.boot?.notes.orEmpty(), id, other.id, if (by < 0) NoteDrop.Before else NoteDrop.After)?.let {
                patch("note", id, mapOf("order" to JsonPrimitive(it.order)))
            }
            is Project -> {
                val new = list.toMutableList().apply { add(i + by, removeAt(i)) }
                run(new.withIndex().filter { (n, p) -> (p as Project).order != n.toDouble() }.map { (n, p) -> patchStep("project", p, "order", n) }, Notice.Text.Moved)
            }
            else -> {
                val (kind, key) = when (x) {
                    is Milestone -> "milestone" to if (x.planned) "qorder" else "order"
                    is Group -> "group" to "order"
                    else -> "release" to "order"
                }
                val value = { e: Entity -> KINDS.getValue(kind).fields(e).getValue(key) }
                run(listOf(patchStep(kind, x, key, value(other)), patchStep(kind, other, key, value(x))), Notice.Text.Moved)
            }
        }
    }

    private fun patchStep(kind: String, x: Entity, key: String, value: Any?) =
        step("patch", "kind" to kind, "id" to x.id, "version" to x.version, "changes" to obj(key to value))

    fun canMoveBy(id: String, by: Int): Boolean = beside(id).let { l -> l.indexOfFirst { it.id == id }.let { it >= 0 && it + by in l.indices } }

    fun indent(id: String) {
        val ws = s.ws ?: return
        val t = ws.task(id) ?: return
        val list = siblings(ws, t)
        val above = list.getOrNull(list.indexOf(t) - 1) ?: return say(Notice.Text.NoTaskAbove)
        setCollapsed(above.id, false)
        moveTo(id, obj("parentId" to above.id, "index" to ws.kids(above.id).size))
        say(Notice.Text.Moved, undo = true)
    }

    fun outdent(id: String) {
        val ws = s.ws ?: return
        val t = ws.task(id) ?: return
        val parent = ws.task(t.parentId) ?: return say(Notice.Text.AlreadyTop)
        moveTo(id, obj("parentId" to parent.parentId, "milestoneId" to parent.milestoneId, "groupId" to parent.groupId, "index" to siblings(ws, parent).indexOf(parent) + 1))
        say(Notice.Text.Moved, undo = true)
    }

    fun placeProject(id: String, parentId: String?) {
        val p = s.ws?.project(id) ?: return
        if (parentId != null) setCollapsed(parentId, false)
        val order = (s.ws?.projects.orEmpty().filter { s.owns(it.id) }.maxOfOrNull { it.order } ?: -1.0) + 1
        run(listOf(step("patch", "kind" to "project", "id" to id, "version" to p.version, "changes" to obj("parentId" to parentId, "order" to order))), Notice.Text.Moved)
    }

    fun placeNote(id: String, parentId: String?) {
        val notes = s.boot?.notes.orEmpty()
        val note = notes.find { it.id == id } ?: return
        // Not below itself.
        if (parentId == note.parentId || notePath(notes, parentId).any { it.id == id }) return
        val last = notes.filter { it.projectId == note.projectId && it.parentId == parentId }.maxOfOrNull { it.order }
        if (parentId != null) setCollapsed(parentId, false)
        patch("note", id, mapOf("parentId" to toJson(parentId), "order" to JsonPrimitive(orderBetween(last, null))))
        say(Notice.Text.Moved, undo = true)
    }

    fun setMilestoneStatus(id: String, status: SetStatus) {
        val m = s.ws?.milestone(id) ?: return
        if (m.status == status) return
        val today = JsonPrimitive(LocalDate.now().toString())
        val changes = buildMap<String, JsonElement> {
            put("status", JsonPrimitive(status.name.lowercase()))
            if (status == SetStatus.Progress && m.startDate == null) put("startDate", today)
            if (status == SetStatus.Done && m.endDate == null) {
                put("endDate", today)
                put("endAuto", JsonPrimitive(true))
            }
            if (m.isDone() && status != SetStatus.Done && m.endAuto) {
                put("endDate", JsonNull)
                put("endAuto", JsonPrimitive(false))
            }
        }
        patch("milestone", id, changes)
        say(
            when (status) {
                SetStatus.Done -> Notice.Text.MilestoneDone
                SetStatus.Progress -> Notice.Text.MilestoneProgress
                else -> Notice.Text.MilestoneOpen
            }, m.title, undo = true,
        )
    }

    /** The server cannot name the copy of what it cannot read. */
    private fun sealedCopy(id: String): Map<String, JsonElement> =
        if (sealer.projectOf(id) == null) emptyMap() else obj("title" to sealer.words.copy.format(s.ws?.task(id)?.title.orEmpty()).take(500))

    fun duplicate(id: String) = act {
        outbox.flushed()
        val copy = net.send("POST", "/api/duplicate", JsonObject(obj("id" to id) + sealedCopy(id))).text("id")
        load()
        select(copy)
        say(Notice.Text.Duplicated)
    }

    private fun convert(path: String, id: String, text: Notice.Text) = act {
        // What is on its way goes first: it may give the thing another version.
        outbox.flushed()
        val x = s.ws?.item(id) ?: return@act
        val done = net.send("POST", path, obj("id" to x.id, "version" to x.version))
        load()
        reveal(done.text("id"))
        remember(done.undoSteps())
        say(text, x.title, undo = true)
    }

    fun toMilestone(taskId: String) { convert("/api/convert", taskId, Notice.Text.NowMilestone) }
    fun toTask(milestoneId: String) { convert("/api/convert-milestone", milestoneId, Notice.Text.NowTask) }

    /** What the server does by reading the text, in several requests: if one fails, what was made goes again. */
    private suspend fun sealedSubtasks(t: Task, items: List<Int>?, headings: List<Int>?): List<JsonObject> {
        val parts: List<Convertible> = if (headings != null) convertibleSections(t.desc, headings) else convertibleItems(t.desc, items)
        val made = ArrayList<Triple<Convertible, String, Int>>()
        fun purge() = made.map { step("purge", "kind" to "task", "id" to it.second) }
        try {
            for (p in parts) {
                val kid = net.send("POST", "/api/kind/task", obj("projectId" to t.projectId, "parentId" to t.id, "title" to p.title.take(500), "desc" to p.desc))
                made += Triple(p, kid.text("id"), kid.count("ref"))
            }
            if (made.isEmpty()) return emptyList()
            val now = net.send("PATCH", "/api/kind/task/${part(t.id)}", obj("version" to t.version, "changes" to obj("desc" to replaceItems(t.desc, made.map { it.first to it.third }))))
            return listOf(step("patch", "kind" to "task", "id" to t.id, "version" to now.count("version"), "changes" to obj("desc" to t.desc))) + purge()
        } catch (e: ApiException) {
            if (made.isNotEmpty()) runCatching { net.send("POST", "/api/steps", obj("steps" to purge())) }
            throw e
        }
    }

    fun toSubtasks(id: String, items: List<Int>? = null, headings: List<Int>? = null) = act {
        outbox.flushed()
        val t = s.ws?.task(id) ?: return@act
        if (sealer.projectOf(id) != null) {
            val back = sealedSubtasks(t, items, headings)
            setCollapsed(id, false)
            load()
            remember(back)
            return@act say(Notice.Text.SubtasksCreated, max(0, back.size - 1), undo = back.isNotEmpty())
        }
        val body = obj("id" to id, "version" to t.version) + listOfNotNull(items?.let { "items" to toJson(it) }, headings?.let { "headings" to toJson(it) })
        val done = net.send("POST", "/api/checklist", JsonObject(body))
        setCollapsed(id, false)
        load()
        remember(done.undoSteps())
        say(Notice.Text.SubtasksCreated, done.count(), undo = true)
    }

    fun releaseFrom(milestoneId: String) {
        val boot = s.boot ?: return
        val m = s.ws?.milestone(milestoneId) ?: return
        val made = make("release", obj("projectId" to m.projectId, "title" to m.title))
        queue(worked(m.title, listOf(made, editOf(boot, "milestone", m.id, obj("releaseId" to made.id)))), false)
        say(Notice.Text.ReleaseCreated, link = made.id)
    }

    private fun setDeps(id: String, deps: (List<String>) -> List<String>, text: Notice.Text, vararg args: Any) {
        val x = s.ws?.item(id) ?: return
        patch(if (x is Task) "task" else "milestone", id, mapOf("deps" to toJson(deps(x.deps))))
        say(text, *args, undo = true)
    }

    fun addDependency(id: String, needs: String) {
        val ws = s.ws ?: return
        setDeps(id, { (it + needs).distinct() }, Notice.Text.DependencySet, ws.item(id)?.title.orEmpty(), ws.item(needs)?.title.orEmpty())
    }
    fun removeDependency(id: String, needs: String) = setDeps(id, { it - needs }, Notice.Text.DependencyRemoved)

    fun archive(kind: String, id: String) {
        val boot = s.boot ?: return
        val title = title(kind, id)
        gone(id)
        queue(worked(title, listOf(stepsOf(boot, listOf(step("archive", "kind" to kind, "id" to id))))), true, Notice.Text.Archived, title)
    }

    fun unarchive(kind: String, id: String) = act {
        outbox.flushed()
        net.send("POST", "/api/kind/$kind/${part(id)}/restore")
        gone(id)
        load()
        say(Notice.Text.Restored, link = id)
    }

    fun archiveDone() {
        val found = doneCandidates(s.ws ?: return, s.projectIds.filter(s::mayEdit))
        if (found.count == 0) return say(Notice.Text.NothingToArchive)
        run(
            found.milestones.map { step("archive", "kind" to "milestone", "id" to it.id) } + found.tasks.map { step("archive", "kind" to "task", "id" to it.id) },
            Notice.Text.ArchivedMany, found.count,
        )
    }

    private fun title(kind: String, id: String): String = s.boot?.let { b -> KINDS[kind]?.find(b, id) }.let {
        when (it) {
            is Item -> it.title
            is Project -> it.name
            is Release -> releaseLabel(it)
            is Note -> named(listOf(it), s.settings.headingTitles)[0].title
            is Group -> it.title
            is Mark -> it.name
            is Pillar -> it.name
            is Term -> it.term
            is Catalog -> it.name
            is ReleaseStage -> it.name
            is ReleaseHeading -> it.title
            null -> s.archive?.entries?.find { e -> e.id == id }?.title.orEmpty()
        }
    }

    /** It is no longer there to be looked at. */
    private fun gone(id: String) { s = s.copy(selected = s.selected.takeIf { it != id }, note = s.note.takeIf { it != id }, multi = s.multi - id) }

    /** Moves it to the trash, or with [forGood] through the trash and out of it. */
    private fun remove(kind: String, id: String, forGood: Boolean, text: Notice.Text) {
        val projects = s.ws?.projects.orEmpty()
        if (kind == "project" && projects.count { s.owns(it.id) } <= 1) return say(Notice.Text.LastProject)
        val title = title(kind, id)
        gone(id)
        if (s.scope == id) setScope(projects.firstOrNull { it.id != id }?.id ?: TaskerState.ALL)
        if (s.lastProject == id) s = s.copy(lastProject = null)
        s.archive?.let { a -> if (a.entries.any { it.id == id }) s = s.copy(archive = a.copy(total = a.total - 1, entries = a.entries.filter { it.id != id })) }
        val boot = s.boot ?: return
        val works = listOfNotNull(stepsOf(boot, listOf(step("trash", "kind" to kind, "id" to id))), Work.Purge.takeIf { forGood })
        queue(worked(title, works), true, text, title)
    }

    fun trash(kind: String, id: String) = remove(kind, id, false, when (kind) {
        "milestone" -> Notice.Text.TrashedMilestone
        "release" -> Notice.Text.TrashedRelease
        "group" -> Notice.Text.GroupDeleted
        "project" -> Notice.Text.ProjectTrashed
        else -> Notice.Text.Trashed
    })

    /** Out of the trash for good; can be undone as long as the app runs. */
    private suspend fun purge(trashIds: List<String>, back: List<JsonElement>, text: Notice.Text, vararg args: Any) {
        val done = net.send("POST", "/api/trash/purge", obj("ids" to trashIds))
        load()
        val undo = done.undoSteps()
        if (undo.isNotEmpty()) remember(undo + back)
        say(text, *args, undo = undo.isNotEmpty())
    }

    fun destroy(kind: String, id: String) = remove(kind, id, true, if (kind == "project") Notice.Text.ProjectDestroyed else Notice.Text.Destroyed)

    fun bulk(action: Bulk) {
        val boot = s.boot ?: return
        val ws = s.ws ?: return
        val all = inOrder(ws, s.multi.mapNotNull(ws::task))
        // Subtasks move along anyway.
        val edits = action is Bulk.SetStatus || action is Bulk.Prio || action is Bulk.SetMark || action is Bulk.Tag
        val tasks = if (edits) all else all.filter { t -> ws.ancestors(t).none { it.id in s.multi } }
        if (tasks.isEmpty()) return
        fun edit(changes: (Task) -> JsonObject) = tasks.map { step("patch", "kind" to "task", "id" to it.id, "version" to it.version, "changes" to changes(it)) }
        fun each(op: String) = tasks.map { step(op, "kind" to "task", "id" to it.id) }
        val works = when (action) {
            is Bulk.Move -> placeOf(boot, tasks.map { it.id }, action.place.fields())
            else -> stepsOf(boot, when (action) {
                is Bulk.SetStatus -> edit { obj("status" to action.status.name.lowercase()) }
                is Bulk.Prio -> edit { obj("prio" to action.prio) }
                is Bulk.SetMark -> edit { obj("markId" to action.mark?.id) }
                is Bulk.Tag -> edit { obj("tags" to if (action.add) (it.tags + action.tag).distinct() else it.tags - action.tag) }
                Bulk.Archive -> each("archive")
                else -> each("trash")
            })
        }
        // Archiving and deleting take the rows away: nothing is selected then.
        if (action == Bulk.Archive || action == Bulk.Trash) s = s.copy(multi = emptySet(), selected = null)
        val n = tasks.size
        val text = when (action) {
            is Bulk.SetStatus -> Notice.Text.BulkStatus
            is Bulk.Prio -> Notice.Text.BulkPrio
            is Bulk.SetMark -> if (action.mark == null) Notice.Text.BulkMarkRemoved else Notice.Text.BulkMark
            is Bulk.Tag -> if (action.add) Notice.Text.BulkTagAdded else Notice.Text.BulkTagRemoved
            is Bulk.Move -> Notice.Text.Moved
            Bulk.Archive -> Notice.Text.ArchivedMany
            Bulk.Trash -> Notice.Text.TrashedMany
        }
        val args: Array<Any> = when {
            action is Bulk.Tag -> arrayOf(action.tag)
            action == Bulk.Archive || action == Bulk.Trash -> arrayOf(n)
            else -> emptyArray()
        }
        queue(worked(tasks[0].title, listOf(works), n), true, text, *args)
    }

    /** As they stand in the plan. */
    private fun inOrder(ws: Workspace, tasks: List<Task>): List<Task> {
        val at = tasks.associateWith { t -> (ws.ancestors(t) + t).map { it.order } }
        return tasks.sortedWith { a, b ->
            val (x, y) = at.getValue(a) to at.getValue(b)
            x.zip(y).firstNotNullOfOrNull { (p, q) -> p.compareTo(q).takeIf { it != 0 } } ?: x.size.compareTo(y.size)
        }
    }

    /** Puts the selected tasks under a new one. */
    fun groupSelected() {
        val boot = s.boot ?: return
        val ws = s.ws ?: return
        val chosen = s.multi.mapNotNull(ws::task)
        val top = inOrder(ws, chosen.filter { t -> ws.ancestors(t).none { a -> a.id in s.multi } })
        val first = top.firstOrNull() ?: return
        if (top.any { it.projectId != first.projectId }) return say(Notice.Text.OtherProject)
        // The new one stands where the topmost chosen one stood.
        val place = obj("parentId" to first.parentId, "milestoneId" to first.milestoneId, "groupId" to first.groupId) +
            if (first.doc && first.parentId == null) obj("doc" to true) else emptyMap()
        val made = make("task", JsonObject(obj("title" to "", "projectId" to first.projectId) + place.filterValues { it !is JsonNull }))
        val there = draw(boot, made)
        val put = stepsOf(there, listOf(step("move", "id" to made.id, "version" to 1, "target" to JsonObject(place + obj("index" to max(0, siblings(ws, first).indexOf(first)))))))
        val works = listOf(made, put, placeOf(draw(there, put), top.map { it.id }, obj("parentId" to made.id)))
        setCollapsed(made.id, false)
        s = s.copy(multi = emptySet())
        queue(worked("", works, top.size), true, Notice.Text.Grouped, top.size)
        select(made.id)
    }

    /* ---- Archive, trash, pictures */

    /** The server cannot search sealed titles: all of it comes, and is looked through here. */
    private suspend fun searchSealed(query: String, of: String) {
        var all = ArchivePage()
        do {
            val page = net.get<ArchivePage>("/api/archive?limit=200&offset=${all.entries.size}" + (if (of == TaskerState.ALL) "" else "&projectId=${part(of)}") + ofFile("&"))
            all = ArchivePage(page.total, all.entries + page.entries, all.tasks + page.tasks, all.milestones + page.milestones)
        } while (page.entries.isNotEmpty() && all.entries.size < page.total)
        if (s.scope != of || s.archiveQuery.trim() != query) return
        val found = all.entries.filter { it.title.contains(query, ignoreCase = true) }
        s = s.copy(archive = all.copy(total = found.size, entries = found))
    }

    private suspend fun loadArchive(more: Boolean) {
        val query = s.archiveQuery.trim()
        val of = s.scope
        if (query.isNotEmpty() && sealer.any) return searchSealed(query, of)
        val before = s.archive?.takeIf { more }
        val ask = "/api/archive?q=${part(query)}&offset=${before?.entries?.size ?: 0}" + (if (of == TaskerState.ALL) "" else "&projectId=${part(of)}") + ofFile("&")
        val page = net.get<ArchivePage>(ask)
        if (s.scope != of || s.archiveQuery.trim() != query) return
        s = s.copy(archive = if (before == null) page else ArchivePage(page.total, before.entries + page.entries, before.tasks + page.tasks, before.milestones + page.milestones))
    }

    fun searchArchive(query: String) {
        s = s.copy(archiveQuery = query)
        quietly { loadArchive(false) }
    }
    fun moreArchive() = quietly { loadArchive(true) }

    /** What is opened by a link lists its own pictures and archive, never the visitor's. */
    private fun ofFile(lead: String): String = s.file?.let { "${lead}file=${part(it)}" }.orEmpty()

    private suspend fun loadTrash() {
        trashBase = net.get("/api/trash")
        show()
    }

    fun restoreTrash(id: String) {
        val title = s.trash?.entries?.find { it.id == id }?.title.orEmpty()
        var said: Notice? = null
        queue(worked(title, listOf(Work.Restore(id))) { done ->
            // Only now is it known where it is.
            val link = done.restored?.takeIf { it.text("kind") in setOf("project", "task", "milestone", "note", "release") }?.text("id")
            if (s.notice === said) s = s.copy(notice = said?.copy(link = link))
        }, false, Notice.Text.TrashRestored, title)
        said = s.notice
    }

    fun purgeTrash(ids: List<String>) {
        if (ids.isEmpty()) return
        val entries = s.trash?.entries.orEmpty().filter { it.id in ids }
        queue(worked(entries.firstOrNull()?.title.orEmpty(), listOf(Work.Empty(ids)), ids.size) { done ->
            if (done.undo.isEmpty()) undone.removeAll { it is Back.Of && it.change === this }
        // The bytes of a picture do not come back.
        }, entries.any { it.kind != "image" }, Notice.Text.DestroyedMany, ids.size)
    }

    private suspend fun loadImages() {
        val list = net.get<ImageList>("/api/bilder" + ofFile("?"))
        s = s.copy(images = list.images, folders = list.folders)
    }

    /** For choosing a picture outside the gallery. */
    fun needImages() { if (s.images == null) quietly { loadImages() } }

    /** `bytes` and `thumb` are WebP or PNG within the limits of the settings. Answers with the picture. */
    suspend fun addImage(name: String, bytes: ByteArray, thumb: ByteArray, mime: String, width: Int, height: Int, projectId: String?, folderId: String? = null): ImageEntry {
        outbox.flushed()
        val type = mime.toMediaType()
        val sealed = projectId?.takeIf(sealer::isSealed)
        val key = sealed?.let(sealer::need)
        fun ready(data: ByteArray) = if (key == null) data else sealFile(key, sealed, data)
        val shown = if (key == null) name else sealText(key, sealed, name)
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("bild", if (key == null) name else "x", ready(bytes).toRequestBody(type))
            .addFormDataPart("vorschau", "vorschau.webp", ready(thumb).toRequestBody("image/webp".toMediaType()))
            .addFormDataPart("name", shown).addFormDataPart("breite", "$width").addFormDataPart("hoehe", "$height")
        projectId?.let { form.addFormDataPart("projekt", it) }
        if (key != null) form.addFormDataPart("hash", sealedHash(key, sealed, bytes))
        folderId?.let { form.addFormDataPart("ordner", it) }
        val entry = json.decodeFromJsonElement(ImageEntry.serializer(), net.call(net.request("/api/bilder").post(form.build()).build()))
        if (s.images != null) loadImages()
        return entry
    }

    private suspend fun image(id: String, what: String) = net.send("POST", "/api/bilder/${part(id)}/$what")
    private suspend fun showImages() {
        loadImages()
        if (s.trash != null) loadTrash()
    }

    fun trashImages(ids: List<String>) = act {
        outbox.flushed()
        for (id in ids) image(id, "loeschen")
        showImages()
        remember { for (id in ids) image(id, "zurueck") }
        say(Notice.Text.ImagesTrashed, ids.size, undo = true)
    }

    fun restoreImages(ids: List<String>) = act {
        outbox.flushed()
        for (id in ids) image(id, "zurueck")
        showImages()
        say(Notice.Text.ImagesRestored, ids.size)
    }

    fun destroyImages(ids: List<String>) = act {
        outbox.flushed()
        val trashed = ids.map { image(it, "loeschen").text("trashId") }
        purge(trashed, emptyList(), Notice.Text.ImagesDestroyed, ids.size)
        showImages()
    }

    fun addFolder(name: String, projectId: String?, parentId: String?) = act {
        outbox.flushed()
        net.send("POST", "/api/bildordner", obj("name" to name, "projectId" to projectId, "parentId" to parentId))
        loadImages()
        say(Notice.Text.FolderCreated, name)
    }

    fun patchFolder(id: String, name: String? = null, parentId: String? = null, toTop: Boolean = false) = act {
        outbox.flushed()
        val before = s.folders.find { it.id == id }?.parentId
        val moves = parentId != null || toTop
        net.send("PATCH", "/api/bildordner/${part(id)}", JsonObject(listOfNotNull(name?.let { "name" to toJson(it) }, if (moves) "parentId" to toJson(parentId) else null).toMap()))
        loadImages()
        if (moves) {
            remember { net.send("PATCH", "/api/bildordner/${part(id)}", obj("parentId" to before)) }
            say(Notice.Text.Moved, undo = true)
        }
    }

    fun deleteFolder(id: String, withContents: Boolean) = act {
        outbox.flushed()
        val name = s.folders.find { it.id == id }?.name.orEmpty()
        net.send("DELETE", "/api/bildordner/${part(id)}${if (withContents) "?inhalt=weg" else ""}")
        showImages()
        say(Notice.Text.FolderDeleted, name)
    }

    fun sortIntoFolder(ids: List<String>, folderId: String?) = act {
        outbox.flushed()
        val before = s.images.orEmpty().filter { it.id in ids }.groupBy({ it.folderId }, { it.id })
        suspend fun sort(ids: List<String>, into: String?) = net.send("POST", "/api/bildordner/einsortieren", obj("ids" to ids, "folderId" to into))
        val copied = sort(ids, folderId).count("copied")
        loadImages()
        if (copied > 0) return@act say(Notice.Text.ImagesCopied, copied)
        remember { for ((folder, list) in before) sort(list, folder) }
        say(Notice.Text.ImagesMoved, ids.size, undo = true)
    }

    /* ---- People and files */

    private val peopleAsked = HashMap<String, Long>()

    /** Fetches who can open a project, at most once a minute. Guests get no names. */
    fun loadPeople(projectId: String) {
        val at = System.nanoTime()
        if (s.account == null || peopleAsked[projectId]?.let { at - it < 60_000_000_000 } == true) return
        peopleAsked[projectId] = at
        scope.launch {
            try {
                val people = net.send("GET", "/api/people/${part(projectId)}").jsonObject.getValue("people")
                s = s.copy(people = s.people + (projectId to json.decodeFromJsonElement(ListSerializer(Member.serializer()), people)))
            } catch (_: ApiException) {
                // The names stay as they are stored in the text.
            }
        }
    }

    suspend fun addFile(projectId: String, name: String, body: RequestBody): FileEntry {
        outbox.flushed()
        var (shown, data) = name to body
        val form = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("projectId", projectId)
        if (sealer.isSealed(projectId)) {
            val key = sealer.need(projectId)
            data = withContext(Dispatchers.IO) { sealFile(key, projectId, okio.Buffer().also(body::writeTo).readByteArray()) }.toRequestBody()
            shown = "x"
            form.addFormDataPart("name", sealText(key, projectId, name)).addFormDataPart("ext", name.substringAfterLast('.', "").lowercase())
        }
        form.addFormDataPart("file", shown, data)
        return json.decodeFromJsonElement(FileEntry.serializer(), net.call(net.request("/api/files").post(form.build()).build()))
    }

    /** Copies an uploaded file to the phone; only once, since an uploaded file never changes. */
    suspend fun download(file: FileLink, to: File) {
        if (to.exists()) return
        to.parentFile?.mkdirs()
        val part = File(to.path + ".part")
        net.answer(net.request("/api/files/${file.id}.${file.ext}").build()) { r ->
            if (!r.isSuccessful) throw ApiException("HTTP ${r.code}", r.code)
            part.outputStream().use { r.body.byteStream().copyTo(it) }
        }
        part.renameTo(to)
    }

    fun isOurs(url: String): Boolean = url.toHttpUrlOrNull()?.let { u -> net.server?.let { it.scheme == u.scheme && it.host == u.host && it.port == u.port } } == true
    /** The session, for a player or a page that fetches by itself. Only for an address of this server. */
    fun sessionFor(url: String): List<Cookie> = if (isOurs(url)) cookies.loadForRequest(url.toHttpUrl()) else emptyList()

    /** Whether a file may come sealed. The players of the system cannot open it: they need it downloaded. */
    val mayBeSealed: Boolean get() = sealer.any

    /** A drawing needs something it belongs to, so this one brings its own task, whose ID is the answer. */
    suspend fun newDrawing(projectId: String, title: String): Pair<String, String> {
        // The brackets would end the reference in the text.
        val name = title.filter { it != '[' && it != ']' }.trim()
        val id = addTask(name, Place(projectId = projectId), obj("desc" to "![[zeichnung:$name]]"))
        return id to addDrawing(id, name)
    }

    /** Creates a drawing for a task or milestone and answers with its name. */
    suspend fun addDrawing(ownerId: String, called: String? = null): String {
        outbox.flushed()
        // Sealed, the server cannot find a name that is still free.
        val wanted = called ?: if (sealer.projectOf(ownerId) == null) null else s.boot?.drawings.orEmpty().filter { (it.taskId ?: it.milestoneId) == ownerId }.map { it.name }.let { taken ->
            generateSequence(1) { it + 1 }.map { n -> sealer.words.drawing + if (n == 1) "" else " $n" }.first { it !in taken }
        }
        val name = api.addDrawing(if (s.ws?.milestone(ownerId) != null) "milestone" else "task", ownerId, wanted).name
        load()
        return name
    }

    fun imageUrl(id: String, small: Boolean = false): String = absolute("/api/bilder/${part(id)}${if (small) "?v=klein" else ""}")
    /** Texts of an encrypted project are not given to a provider. */
    private val previews = java.util.concurrent.ConcurrentHashMap<String, PreviewAnswer>()
    /** The server answers only a few at a time, and a page may be full of links. */
    private val asking = kotlinx.coroutines.sync.Semaphore(4)

    /** For the card at a link. None in encrypted projects, because the server would learn the address, and none for guests. */
    suspend fun preview(projectId: String, url: String): LinkPreview? {
        if (sealer.isSealed(projectId) || s.account == null) return null
        previews[url]?.let { return it.preview }
        asking.acquire()
        return try { api.preview(url).also { previews[url] = PreviewAnswer(it) } } catch (_: ApiException) { null } finally { asking.release() }
    }

    fun canAskAi(projectId: String): Boolean = s.boot?.ai != null && !sealer.isSealed(projectId)
    /** Asks the AI about a text in this page or item. `onText` gets each piece, not on the thread of the surface. Answers whether it was cut. */
    suspend fun askAi(id: String, action: String, text: String, more: String, onText: (String) -> Unit): Boolean {
        fun left(n: Int?) { base?.let { b -> know(b.copy(ai = b.ai?.copy(left = n))) } }
        count("ai_used", mapOf("action" to action), id)
        return try {
            net.askAi(id, action, text, more, onText).also { left(it.left) }.cut
        } catch (e: ApiException) {
            if (e.status == 429) left(0)
            throw e
        }
    }

    /** The drawing as a picture; the server answers 204 if there is none yet. */
    fun drawingUrl(ownerId: String, name: String, dark: Boolean): String {
        val kind = if (s.ws?.milestone(ownerId) != null) "milestoneId" else "taskId"
        // With the version, a changed drawing is another picture for whoever keeps pictures by their address.
        val version = s.boot?.drawings?.find { (it.taskId ?: it.milestoneId) == ownerId && it.name == name }?.version ?: 0
        return absolute("/api/zeichnungsbild?$kind=${part(ownerId)}&name=${part(name)}&kante=1600${if (dark) "&thema=dunkel" else ""}&v=$version")
    }
    /** Makes an address from a text (`/api/bilder/…`) complete. */
    fun absolute(url: String): String = net.server?.resolve(url)?.toString() ?: url

    /* ---- Design book */

    /** `rows`: every section with its level, in order. */
    fun setOutline(projectId: String, rows: List<Pair<String, Int>>) =
        run(listOf(step("outline", "projectId" to projectId, "rows" to rows.map { (id, level) -> obj("id" to id, "level" to level) })), Notice.Text.SectionMoved)

    fun deleteDrawing(id: String, name: String) = act {
        outbox.flushed()
        val at = s.boot?.drawings?.find { it.id == id }
        val owner = (at?.taskId ?: at?.milestoneId)?.takeIf { sealer.projectOf(it) != null }?.let { s.ws?.item(it) }
        val shows = "![[zeichnung:$name]]"
        val back = ArrayList<JsonElement>()
        // The server cannot take it out of a text it cannot read. The text first: if somebody changed it, nothing is gone.
        if (owner != null && shows in owner.desc) {
            val kind = if (owner is Task) "task" else "milestone"
            val desc = owner.desc.replace(shows, "").replace(Regex("\n{3,}"), "\n\n").trim()
            val now = net.send("PATCH", "/api/kind/$kind/${part(owner.id)}", obj("version" to owner.version, "changes" to obj("desc" to desc)))
            back += step("patch", "kind" to kind, "id" to owner.id, "version" to now.count("version"), "changes" to obj("desc" to owner.desc))
        }
        val done = net.send("DELETE", "/api/drawings/${part(id)}")
        load()
        remember(done.undoSteps() + back)
        say(Notice.Text.DrawingDeleted, name, undo = true)
    }

    /* ---- Settings and account */

    fun setSettings(changes: Map<String, JsonElement>) {
        val before = s.settings
        val type = Settings.serializer()
        s = s.copy(settings = json.decodeFromJsonElement(type, JsonObject(json.encodeToJsonElement(type, before).jsonObject + changes)))
        scope.launch {
            try {
                // The answer first: `s.copy(x = <waits>)` would write back everything as it was before the wait.
                val saved = json.decodeFromJsonElement(type, net.send("PATCH", "/api/settings", JsonObject(changes)))
                s = s.copy(settings = saved)
            } catch (_: ApiException) {
                s = s.copy(settings = before)
                say(Notice.Text.SettingsFailed)
            }
        }
    }

    suspend fun updateAccount(name: String, avatar: String) {
        setAccount(net.send("PATCH", "/api/account", obj("name" to name, "avatar" to avatar)))
    }
    private fun setAccount(answer: JsonElement) {
        s = s.copy(account = json.decodeFromJsonElement(Account.serializer(), answer.jsonObject.getValue("account")))
    }
    suspend fun setPicture(webp: ByteArray) {
        outbox.flushed()
        setAccount(net.call(net.request("/api/account/picture").put(webp.toRequestBody("image/webp".toMediaType())).build()))
    }
    /** Takes over the picture one has at a connected provider. */
    suspend fun takePicture(provider: String) = setAccount(net.send("POST", "/api/account/picture/${part(provider)}"))

    suspend fun loadConnections() = setConnections(net.send("GET", "/api/connections"))
    suspend fun disconnect(provider: String) = setConnections(net.send("DELETE", "/api/connections/${part(provider)}"))
    private fun setConnections(answer: JsonElement) {
        s = s.copy(connections = json.decodeFromJsonElement(Connections.serializer(), answer))
    }

    /**
     * The page to open in the browser to connect an account elsewhere. It comes back with a code to [openLink], which is
     * worth nothing without the secret kept here: another app that catches it can do nothing with it.
     */
    fun connectUrl(provider: String): String = oauthUrl(provider).build().toString()

    /** The same to sign in with it. */
    fun signInUrl(provider: String): String = oauthUrl(provider, SIGN_IN).build().toString()

    /** The same for the right to write to repositories, which signing in does not ask for. */
    fun githubConnectUrl(): String = oauthUrl("github").addQueryParameter("repo", "1").build().toString()

    private fun oauthUrl(provider: String, what: String = CONNECT): HttpUrl.Builder {
        val bytes = ByteArray(32).also(SecureRandom()::nextBytes)
        val base = Base64.getUrlEncoder().withoutPadding()
        val verifier = base.encodeToString(bytes)
        // Android may end the app while the browser is in front.
        storage.put("oauth", "$what $verifier ${net.server}")
        return net.url("/api/oauth/${part(provider)}").newBuilder()
            .addQueryParameter("app", OAUTH_LINK)
            .addQueryParameter("challenge", base.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray())))
    }

    private fun connected(code: String) {
        val (what, verifier, server) = storage.get("oauth")?.split(' ')?.takeIf { it.size == 3 } ?: return
        storage.put("oauth", null)
        scope.launch {
            // At a cold start it finds out first that nobody is signed in, and would say so afterwards.
            connecting?.join()
            // Another server must not get what opens the account at this one.
            if (net.server.toString() != server) return@launch
            if (what == SIGN_IN) return@launch signedIn(code, verifier)
            try {
                net.send("POST", "/api/oauth/exchange", JsonObject(obj("code" to code, "verifier" to verifier) + obj("link" to true)))
                loadConnections()
                runCatching { loadGithub() }
                say(Notice.Text.AccountConnected)
            } catch (e: ApiException) {
                fail(e)
            }
        }
    }

    private suspend fun signedIn(code: String, verifier: String) {
        if (s.account != null) return
        (s.phase as? Phase.SignedOut)?.let { s = s.copy(phase = it.copy(failed = null)) }
        try {
            val account = net.send("POST", "/api/oauth/exchange", obj("code" to code, "verifier" to verifier)).jsonObject["account"]
            // Nobody here has it: the server remembers who it was and says so to the sign-in page.
            if (account is JsonObject) enter(json.decodeFromJsonElement(Account.serializer(), account)) else connect()
        } catch (e: ApiException) {
            val phase = s.phase as? Phase.SignedOut ?: return fail(e)
            s = s.copy(phase = phase.copy(failed = e.message))
        }
    }

    /* ---- Usage data and feedback */

    /** Set as long as the person agreed to usage data. */
    var onCount: ((String, Map<String, Any?>) -> Unit)? = null

    /** The events of `DwellEvents` in `src/shared/dwell.ts`. [about]: ids of what it happened in; of an encrypted project nothing is counted. */
    fun count(event: String, props: Map<String, Any?> = emptyMap(), vararg about: String?) {
        if (about.none { sealer.projectOf(it) != null }) onCount?.invoke(event, props)
    }

    suspend fun answerDwell(agreed: Boolean? = null, feedbackAsked: Boolean = false) {
        val now = net.send("PATCH", "/api/dwell", obj(*listOfNotNull(agreed?.let { "agreed" to it }, if (feedbackAsked) "feedbackAsked" to true else null).toTypedArray()))
        base?.let { know(it.copy(dwell = if (now is JsonObject) json.decodeFromJsonElement(DwellState.serializer(), now) else null)) }
    }

    /** The answer about usage data, given in the question or in the settings. */
    fun shareUsage(agreed: Boolean) = quietly { answerDwell(agreed) }

    suspend fun dwellToken(): String? = (net.send("GET", "/api/dwell/token").jsonObject["token"] as? JsonPrimitive)?.contentOrNull

    /* ---- AI agents */

    private suspend fun agents(method: String, path: String = "", body: JsonObject? = null) {
        // The answer first, as in [setSettings].
        val now = json.decodeFromJsonElement(AgentSettings.serializer(), net.send(method, "/api/agents$path", body))
        s = s.copy(agents = now)
    }

    /** [quiet]: says nothing about new requests. */
    suspend fun loadAgents(quiet: Boolean = false) {
        val before = s.agents?.requests.orEmpty().map { it.id }
        try {
            agents("GET")
        } catch (e: ApiException) {
            // A server from before this.
            if (e.status != 404) throw e
            s = s.copy(agents = null)
        }
        val now = s.agents ?: return
        val fresh = now.pending.firstOrNull { it.id !in before }
        if (fresh != null && !quiet) say(Notice.Text.AgentAsks, now.connections.firstOrNull { it.id == fresh.tokenId }?.name.orEmpty())
    }
    suspend fun setAgentDefault(caps: List<String>) = agents("PATCH", body = obj("default" to caps))
    /** `null` follows what counts without a choice. */
    suspend fun setAgentAccess(id: String, caps: List<String>?) = agents("PATCH", "/${part(id)}", obj("access" to caps))
    suspend fun setAgentGrant(id: String, projectId: String, caps: List<String>?) = agents("PATCH", "/${part(id)}", obj("grants" to obj(projectId to caps)))
    suspend fun setAgentCreates(id: String, may: Boolean) = agents("PATCH", "/${part(id)}", obj("mayCreateProjects" to may))
    suspend fun denyAgent(requestId: String) = agents("POST", "/requests/${part(requestId)}", obj("approve" to false))
    /** [projectId]: `null` only if the request names no project. */
    suspend fun approveAgent(requestId: String, projectId: String?, caps: List<String>) =
        agents("POST", "/requests/${part(requestId)}", if (projectId == null) obj("approve" to true) else obj("approve" to true, "projectId" to projectId, "caps" to caps))

    /* ---- Copies on GitHub */

    private suspend fun github(method: String, path: String = "", body: JsonObject? = null): Github {
        val answer = json.decodeFromJsonElement(Github.serializer(), net.send(method, "/api/github$path", body))
        // The key and the list are for whoever asked, not to be kept.
        s = s.copy(github = answer.copy(key = null, repos = emptyList(), code = null, waiting = false))
        return answer
    }

    suspend fun loadGithub() {
        try {
            github("GET")
        } catch (e: ApiException) {
            // A server from before this.
            if (e.status != 404) throw e
            s = s.copy(github = null)
        }
    }

    /** The key, if the copy is encrypted. Throws with `ask` = `replace` if a project is there already. */
    suspend fun githubKeep(projectId: String, name: String, private: Boolean, encrypted: Boolean, send: GithubWhen = GithubWhen(), replace: Boolean = false): String? =
        github("PUT", "/projects/${part(projectId)}", obj("name" to name, "private" to private, "encrypted" to encrypted, "replace" to replace, "when" to body(send))).key
    suspend fun githubWhen(projectId: String, send: GithubWhen) { github("PATCH", "/projects/${part(projectId)}", obj("when" to body(send))) }
    private fun body(w: GithubWhen): JsonObject = when (w.mode) {
        "time" -> obj("mode" to w.mode, "hours" to w.hours)
        "changes" -> obj("mode" to w.mode, "count" to w.count)
        else -> obj("mode" to w.mode)
    }

    /**
     * Lets the server send what is due by its own rules; for the work in the background, which may run before anything is
     * loaded. False if it is worth another try later.
     */
    suspend fun githubDue(): Boolean = withContext(scope.coroutineContext.minusKey(Job)) {
        // Woken up for this alone, the server on this device has yet to start.
        if (onDevice) connecting?.join()
        if (net.server == null || s.file != null) return@withContext true
        try {
            github("POST", "/due")
            true
        } catch (e: ApiException) {
            e.status != 0 && e.status < 500
        }
    }
    /** `replace` writes over what somebody else changed there: only ever on the person's word. */
    suspend fun githubSend(projectId: String, replace: Boolean = false) {
        github("POST", "/projects/${part(projectId)}/sync", if (replace) obj("replace" to true) else null)
    }
    /** Connects without a page that leads back here: the person types this code at GitHub. */
    suspend fun githubStartCode(): GithubCode? = github("POST", "/device").code
    /** True until they have. Throws if they refused, or the code is too old. */
    suspend fun githubPollCode(): Boolean = github("POST", "/device/poll").waiting
    /** Which side stays, by [GithubClash.key]: `mine` or `theirs`. */
    suspend fun githubAnswer(projectId: String, answers: Map<String, String>) {
        github("POST", "/projects/${part(projectId)}/answers", obj("answers" to JsonObject(answers.mapValues { JsonPrimitive(it.value) })))
    }
    /** Only once the person says so: it lets the server delete the readable copy. */
    suspend fun githubKeySaved(projectId: String) { github("POST", "/projects/${part(projectId)}/key-saved") }
    suspend fun githubStop(projectId: String) { github("DELETE", "/projects/${part(projectId)}") }
    suspend fun githubKey(projectId: String): String? = github("GET", "/projects/${part(projectId)}/key").key
    suspend fun githubRepos(): List<GithubRepo> = github("GET", "/repos").repos
    /** Throws with `ask` = `key` if the copy is encrypted and the key is missing or wrong. */
    suspend fun githubRestore(repo: String, key: String?, keep: Boolean) {
        github("POST", "/restore", JsonObject(obj("repo" to repo, "keep" to keep) + if (key == null) emptyMap() else obj("key" to key)))
    }
    suspend fun githubForgetRestore() { github("DELETE", "/restore") }
    suspend fun githubDisconnect() { github("DELETE", "/account") }

    fun isSealed(projectId: String): Boolean = sealer.isSealed(projectId)
    /** Whether the project or one below it is encrypted here; its copy has to be then, too. */
    fun sealedTree(projectId: String): Boolean = withSubProjects(s.ws?.projects.orEmpty(), projectId).any(sealer::isSealed)

    /** A project that has just come about on the server. */
    suspend fun openArrived(projectId: String) {
        load()
        setScope(projectId)
        setView(View.Notes)
        openNote(null)
        select(null)
    }

    /* ---- Pages */

    /** Whether [joinPage] leads to a text now: without a connection only pages opened before have one here. */
    fun joinable(id: String): Boolean = s.live || s.file != null || copy.has(id)

    /** A page, or what has a description, or the room of a project. null without a live server: then [saveText] does it. */
    fun joinPage(id: String): LivePage? = if (s.unsent(id)) null else socket?.join(id)

    /**
     * Saves a description that somebody wrote on the basis of `base`. What others changed in it meanwhile stays; where
     * both changed the same spot ours counts for now, and a question says so.
     */
    fun saveText(kindName: String, id: String, base: String, desc: String) {
        val kind = KINDS.getValue(kindName)
        fun now() = s.boot?.let { kind.find(it, id) }
        val current = now() ?: return if (s.archive?.run { tasks.any { it.id == id } || milestones.any { it.id == id } } == true) patch(kindName, id, mapOf("desc" to JsonPrimitive(desc)))
            // Deleted elsewhere while somebody wrote here: the server says so, and it is asked about.
            else queue(worked("", listOf(Work.Edit(kindName, id, obj("desc" to desc), obj("desc" to base)))), false)
        val theirs = (kind.fields(current)["desc"] as? JsonPrimitive)?.content.orEmpty()
        val merged = mergeText(base, desc, theirs)
        if (merged.lost) ask(textClash(kindName, id, nameOf(kind.fields(current)), base, desc, theirs))
        // What somebody else writes until it is sent is merged in then.
        if (merged.text != theirs) patch(kindName, id, mapOf("desc" to JsonPrimitive(merged.text)))
    }

    /* ---- Canvases */

    private val canvases = HashMap<String, CanvasDoc>()
    private val canvasHost = object : CanvasHost {
        override val scope get() = this@Tasker.scope
        override fun isNew(id: String) = s.unsent(id)
        override fun locked(id: String) = sealer.projectOf(id)?.let { sealer.keyOf(it) == null } == true
        override suspend fun load(id: String) = net.decode(ListSerializer(CanvasRow.serializer()), net.send("GET", "/api/canvas/${part(id)}").jsonObject.getValue("items"))
        override suspend fun send(id: String, items: List<CanvasRow>, text: String?) {
            val rows = items.map { obj("id" to it.id, "data" to it.data) }
            net.send("POST", "/api/canvas/${part(id)}", if (text == null) obj("items" to rows) else obj("items" to rows, "text" to text))
        }
        override suspend fun kept(id: String, waits: Boolean) = if (s.file != null) null else copy.readCanvas(id, waits)
        override fun keep(id: String, rows: List<CanvasRow>, waits: Boolean) {
            // Not known where it belongs, it counts as encrypted.
            if (s.file == null) copy.keepCanvas(id, rows, waits, sealer.any && (sealer.projectOf(id) != null || sealer.homeOf(id) == null))
        }
        override fun failed(e: ApiException) = fail(e)
    }

    /** One for each canvas, however many show it. Has to be left again. */
    fun joinCanvas(id: String): CanvasDoc = canvases.getOrPut(id) { CanvasDoc(id, canvasHost) { d -> canvases.remove(d.id, d) } }.join()

    /** Whoever else is at the canvas. null without a live server. Has to be left again. */
    fun joinOthers(doc: CanvasDoc, changed: () -> Unit): Others? = joinPage(doc.id)?.let { page ->
        fun <T> keyed(plain: T, with: (SealKey, String) -> T?): T? = sealer.projectOf(doc.id)?.let { p -> sealer.keyOf(p)?.let { with(it, p) } } ?: plain.takeIf { sealer.projectOf(doc.id) == null }
        Others(page, doc, scope, { said -> keyed(said) { key, p -> sealText(key, p, said) } }, { said -> keyed(said) { key, p -> runCatching { openWhole(key, p, said, "") }.getOrNull() } }, changed)
    }

    /** Something may have been missed, or a key has come. What the last time left goes out. */
    private fun canvasesAgain() {
        for (d in canvases.values.toList()) scope.launch { d.fetch() }
        for (id in copy.ink.toList()) if (id !in canvases) joinCanvas(id).leave()
    }
    /** What is not sent goes out now: the app may be about to end. */
    fun flushCanvases() { for (d in canvases.values.toList()) if (d.unsent) scope.launch { d.flush() } }

    /** The tools on a canvas, as they were left. */
    var canvasTools: String?
        get() = storage.get("canvasTools")
        set(v) = storage.put("canvasTools", v)

    val guestName: String get() = storage.get("guestName").orEmpty()
    fun setGuestName(name: String) {
        storage.put("guestName", name.trim().ifEmpty { null })
        socket?.setName(name.trim())
    }

    fun refineInGodot(taskId: String, prompt: String?) = act {
        net.send("POST", "/api/godot/refine", JsonObject(obj("taskId" to taskId, "mode" to "rewrite") + if (prompt.isNullOrBlank()) emptyMap() else obj("prompt" to prompt)))
        // An answer of the add-on may have been quicker.
        if (taskId !in s.refines) s = s.copy(refines = s.refines + (taskId to ("sent" to null)))
        say(Notice.Text.GodotSent)
    }

    fun leaveShared(id: String) = act {
        val name = s.ws?.project(id)?.name ?: s.boot?.sharedNotes?.find { it.id == id }?.title.orEmpty()
        api.unsharePerson(id, s.account?.id ?: return@act)
        if (s.scope == id) setScope(TaskerState.ALL)
        load()
        say(Notice.Text.Left, name)
    }

    private companion object {
        const val LATER_MS = 1_000L
        const val ANSWER_MS = 8_000L
        val FOLDS = MapSerializer(String.serializer(), Boolean.serializer())
        /** Views with room for a page beside them. */
        val PANE_VIEWS = setOf(View.Plan, View.SkillTree, View.Timeline)
    }
}
