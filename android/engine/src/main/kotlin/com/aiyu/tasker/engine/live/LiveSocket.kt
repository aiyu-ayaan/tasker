package com.aiyu.tasker.engine.live

import com.aiyu.tasker.engine.logic.mergeText
import com.aiyu.tasker.engine.net.json
import com.aiyu.tasker.engine.net.obj
import com.aiyu.tasker.engine.seal.fromBase64Url
import com.aiyu.tasker.engine.seal.openBytes
import com.aiyu.tasker.engine.seal.sealBytes
import com.aiyu.tasker.engine.seal.toBase64Url
import com.aiyu.tasker.engine.text.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.*
import okhttp3.*
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.random.Random

/** Port of `src/client/liveSocket.ts`; what is said on the wire stands in `live/src/wire.rs`. */
private const val OPEN = 1
private const val EDIT = 2
private const val CLOSE = 3
private const val SYNC = 1
private const val ACK = 4
private const val GONE = 5
private const val ROLE = 6
/** Documents of encrypted projects. */
private const val SEALED_SYNC = 7
private const val JOB = 8
private const val SEALED_EDIT = 9
private const val SEALED_OPEN = 10
private const val DONE = 11
private const val HOLD = 12
/** Flags of a result. */
private const val FULL = 1
private const val FAILED = 2
/** Somebody who came only to hand in a text others left behind stays at most this long. */
private const val HELP_MS = 15_000L

private const val SEND_MS = 40L
private const val CURSOR_MS = 100L
/** A cursor that comes this soon after an edit belongs to whoever wrote it. */
private const val WROTE_MS = 1000L
private const val RETRY_MIN_MS = 500L
private const val RETRY_MAX_MS = 15_000L
private const val OPENING_MS = 10_000L
private const val KEEP_MS = 500L

private fun frame(kind: Int, id: String, vararg parts: ByteArray): ByteString {
    val name = id.toByteArray()
    val out = ByteBuffer.allocate(2 + name.size + parts.sumOf { it.size }).put(kind.toByte()).put(name.size.toByte()).put(name)
    parts.forEach(out::put)
    return out.array().toByteString()
}

private fun number(n: Int): ByteArray = ByteBuffer.allocate(4).putInt(n).array()

private fun sized(part: ByteArray): List<ByteArray> = listOf(number(part.size), part)
/** Parts with their lengths in front, from `at` on. */
private fun partsOf(data: ByteArray, from: Int): List<ByteArray> = buildList {
    var at = from
    while (at < data.size) {
        val to = at + 4 + ByteBuffer.wrap(data, at, 4).int
        add(data.copyOfRange(at + 4, to))
        at = to
    }
}

/** What is needed to open a document. */
internal sealed interface LiveKey {
    data object None : LiveKey
    data object Locked : LiveKey
    class Of(val sealing: LiveSealing) : LiveKey
}

/** Of a document with nothing in it. */
private val EMPTY_STATE = byteArrayOf(0)

internal interface LiveListener {
    /** A message about a change, as in the event stream. */
    fun event(data: JsonObject)
    /** Connected; something may have been missed. */
    fun ready()
    fun lost()
    /** Could not connect at all. */
    fun refused()
}

/** One page. All of it runs on the thread of [LiveSocket.scope]. */
internal class LiveDoc(override val id: String, private val socket: LiveSocket) : LivePage {
    private class Other(val name: String, val avatar: String, val guest: Boolean, val cursor: String?, val wroteAt: Long = 0)

    override val state = MutableStateFlow(LivePageState())
    var users = 0

    private var page = YNative.create()
    private var closed = false
    private var synced = false
    private var role = 1
    private var epoch = ByteArray(8)
    private var seq = 0
    private var acked = 0
    /** Written here and not sent yet. */
    private var dirty = false
    private var sending: Job? = null
    private var cursor: String? = null
    private var caret: Caret? = null
    private var telling: Job? = null
    private var people = LinkedHashMap<Int, Other>()
    private var heardAt = 0L
    /** Set in an encrypted project. shortcut: sealing runs on the thread of the socket, which keeps the order; move it off when pages of megabytes stutter. */
    private var sealing: LiveSealing? = null
    /** The encrypted project the document is from, which may be another state of things than [sealing]. */
    private var home: String? = null
    /** The page was made here from the text, only to be read: there is no shared document, or an outdated one. */
    private var local = false
    /** Opened only to do a job. */
    var helping = false

    /** Until the store has answered, nothing is asked of the server. */
    private var looked = false
    private var stored: JsonObject? = null
    /** The stored page holds something the server may not have. */
    private var unsent = false
    /** The text as the server last confirmed it. */
    private var confirmed: DocNode? = null
    /** What was written here in a document the server has replaced: the text it began with, and the text now. */
    private var owed: Pair<String, String>? = null
    private var keeping: Job? = null

    val pending: Boolean get() = dirty || acked < seq || unsent || owed != null

    /** Once, right after it was made. */
    fun begin(): Job = socket.scope.launch {
        socket.pages?.let { pages -> stored = pages.read(id, true)?.also { unsent = true } ?: pages.read(id, false) }
        looked = true
        if (closed) return@launch
        recall()
        if (socket.open) hello()
    }
    var read: Job? = null

    /** Shows the page as it was kept, until the server has one. */
    private fun recall() {
        val from = stored ?: return
        if (synced) return
        val sealed = (socket.sealingFor(id) as? LiveKey.Of)?.sealing
        val project = from["project"]?.jsonPrimitive?.contentOrNull
        val shut = (from["shut"] as? JsonPrimitive)?.booleanOrNull == true
        // Without the key it stays closed; [hello] comes back to it.
        if (if (shut) project != null && socket.sealingFor(id) == LiveKey.Locked else project != null && project != sealed?.project) return
        fun open(b: ByteArray) = if (shut) openBytes(socket.pages!!.guard!!, "page.$id", b) else if (project != null) sealed!!.open(b) else b
        fun part(key: String) = (from[key] as? JsonPrimitive)?.contentOrNull?.let { open(fromBase64Url(it)) }
        stored = null
        runCatching {
            confirmed = part("confirmed")?.let { json.decodeFromString(DocNode.serializer(), it.decodeToString()) }
            YNative.apply(page, part("state")!!)
            YNative.take(page)
            epoch = fromBase64Url(from.getValue("epoch").jsonPrimitive.content)
            role = from.getValue("role").jsonPrimitive.int
            // If its encryption has changed since, [hello] brings it in as text.
            home = project
            sealing = sealed?.takeIf { it.project == project }
            synced = true
            show()
        }.onFailure {
            unsent = false
            reset()
            tell()
        }
    }

    private fun keepSoon() {
        if (socket.pages != null && keeping == null) keeping = socket.scope.launch {
            delay(KEEP_MS)
            keeping = null
            keep()
        }
    }

    private fun keep() {
        keeping?.cancel()
        keeping = null
        val pages = socket.pages ?: return
        // What was made here only to be read is made again from the text, and a room without a text has nothing to keep.
        if (!synced || local || socket.isRoom(id)) return
        val sealed = sealing
        val guard = pages.guard
        // Nothing readable of what is encrypted by now.
        if (guard == null && outdated) return
        fun ready(b: ByteArray) = toBase64Url(if (guard != null) sealBytes(guard, "page.$id", b) else sealed?.seal(b) ?: b)
        pages.keep(id, obj(
            "project" to home, "shut" to (guard != null), "epoch" to toBase64Url(epoch), "role" to role, "state" to ready(YNative.diff(page, EMPTY_STATE)),
            "confirmed" to confirmed?.let { ready(json.encodeToString(DocNode.serializer(), it).toByteArray()) },
        ), pending)
    }

    /** The document at the server is another one now: what it does not have is brought in as text once that is there. */
    private fun owe() {
        if (owed == null && pending) state.value.doc?.let { owed = serializeMarkdown(confirmed ?: return@let) to serializeMarkdown(it) }
    }

    private fun settle() {
        unsent = false
        val (from, mine) = owed ?: return
        if (!synced) return
        owed = null
        if (role != 2) return
        val merged = mergeText(from, mine, serializeMarkdown(json.decodeFromString(DocNode.serializer(), YNative.json(page)))).text
        YNative.set(page, json.encodeToString(DocNode.serializer(), withTrailingLine(parseMarkdown(merged))))
        written()
    }

    override fun edit(doc: DocNode, base: Int): Boolean {
        val now = state.value
        if (closed || !now.canWrite || now.remote != base) return false
        YNative.set(page, json.encodeToString(DocNode.serializer(), doc))
        written()
        socket.wroteAt.value = System.currentTimeMillis()
        state.value = now.copy(doc = doc, pending = true, people = located(doc))
        return true
    }

    private fun written() {
        dirty = true
        keepSoon()
        if (sending == null) sending = socket.scope.launch {
            delay(SEND_MS)
            flush()
        }
    }

    fun flush() {
        sending?.cancel()
        sending = null
        // While there is no connection it all stays in the page; the next handshake finds what is missing.
        if (!dirty || !synced || !socket.open) return
        val update = YNative.take(page)
        dirty = false
        if (update.isEmpty()) return
        sendEdit(update)
        // At the end of a line the cursor stays the same while one writes; that it comes again tells who does.
        if (cursor != null) tellCursor()
    }

    private fun sendEdit(update: ByteArray) {
        val sealed = sealing
        socket.send(if (sealed == null) frame(EDIT, id, number(++seq), update) else frame(SEALED_EDIT, id, number(++seq), sealed.seal(update)))
    }

    override fun setCaret(caret: Caret?) {
        val doc = state.value.doc
        if (closed || doc == null) return
        this.caret = caret
        val line = caret?.let { c -> linesOf(doc).firstOrNull { it.path == c.path } }
        point(if (caret == null || line == null) null else YNative.cursor(page, caret.path.toIntArray(), Edits.toDocOffset(line, caret.offset)))
    }

    override fun setPlace(at: String?) { if (!closed) point(at) }

    private fun point(at: String?) {
        if (at == cursor) return
        cursor = at
        tellCursor()
    }
    private fun tellCursor() {
        if (telling == null) telling = socket.scope.launch {
            delay(CURSOR_MS)
            telling = null
            if (synced) socket.send(obj("cursor" to obj("doc" to id, "at" to cursor)).toString())
        }
    }

    override fun undo() = step(false)
    override fun redo() = step(true)
    private fun step(redo: Boolean) {
        if (closed || !state.value.canWrite || !YNative.undo(page, redo)) return
        written()
        show()
    }

    override fun leave() = socket.leave(this)

    /** The page has another text than the one shown. */
    private fun show() {
        val doc = if (synced) json.decodeFromString(DocNode.serializer(), YNative.json(page)) else null
        val before = state.value
        val lines = doc?.let(::linesOf).orEmpty()
        caret = cursor?.let { place(it, lines) } ?: caret?.takeIf { c -> lines.any { it.path == c.path && c.offset <= it.text.length } }
        state.value = before.copy(doc = doc, remote = before.remote + 1, caret = caret, people = located(doc, lines))
        tell()
    }

    /** Everything but the text. */
    private fun tell() {
        if (synced && !pending) state.value.doc?.let { if (it !== confirmed) { confirmed = it; keepSoon() } }
        state.value = state.value.copy(canWrite = synced && role == 2, gone = gone, full = full, pending = pending)
    }

    private var gone = false
    private var full = false

    private fun place(at: String, lines: List<Line>): Caret? {
        val found = YNative.locate(page, at) ?: return null
        val path = found.take(found.size - 1)
        val line = lines.firstOrNull { it.path == path } ?: return null
        return Caret(path, Edits.toLineOffset(line, found.last()))
    }

    private fun located(doc: DocNode?, lines: List<Line> = if (people.values.any { it.cursor != null } && doc != null) linesOf(doc) else emptyList()): List<Person> =
        people.filterKeys { it != socket.me }.map { (id, p) -> Person(id, p.name, p.avatar, p.guest, p.cursor?.let { place(it, lines) }, p.wroteAt, p.cursor) }

    private fun reset() {
        YNative.free(page)
        page = YNative.create()
        synced = false
        epoch = ByteArray(8)
        dirty = false
        acked = seq
        full = false
        local = false
    }

    /** The connection stands. */
    fun hello() {
        if (!looked) return
        val key = socket.sealingFor(id)
        // Without the key there is nothing to open.
        gone = key == LiveKey.Locked
        if (gone) return tell()
        recall()
        val now = (key as? LiveKey.Of)?.sealing
        if (now?.project != home) {
            owe()
            reset()
            show()
        }
        sealing = now
        home = now?.project
        if (now != null) return socket.send(frame(SEALED_OPEN, id, epoch))
        socket.send(frame(OPEN, id, epoch, YNative.stateVector(page)))
    }

    /** Encryption was turned on or off, or the text is in another project now. */
    val outdated: Boolean get() = when (val now = socket.sealingFor(id)) {
        LiveKey.Locked -> false
        LiveKey.None -> home != null
        is LiveKey.Of -> now.sealing.project != home
    }
    val isGone: Boolean get() = gone

    /** The server cannot say what is missing on either side: it sends all, and the difference is found here. */
    private fun takeSealed(sealing: LiveSealing, data: ByteArray) {
        val told = data.copyOfRange(1, 9)
        val built = data[9].toInt() == 1
        val parts = partsOf(data, 10)
        val (base, now, stored) = parts
        // The document opens, so the key is right: an edit that does not was not made with it.
        val updates = (if (stored.isEmpty()) emptyList() else listOf(sealing.open(stored))) + parts.drop(3).mapNotNull { runCatching { sealing.open(it) }.getOrNull() }
        val writes = data[0].toInt() == 2
        // Somebody who writes gets the shared document. A reader with nobody there to make it sees the text as it is.
        val alone = !writes && (!built || !base.contentEquals(now))
        val text = if (alone) sealing.openText(now.decodeToString()) else ""
        val fresh = local || alone || !told.contentEquals(epoch)
        if (fresh) { owe(); reset() }
        role = data[0].toInt()
        local = alone
        epoch = if (alone) ByteArray(8) else told
        YNative.take(page)
        dirty = false
        acked = seq
        if (alone) {
            bringTogether(page, null, text)
            YNative.take(page)
        } else updates.forEach { YNative.apply(page, it) }
        synced = alone || built
        if (synced && writes && !fresh) {
            val theirs = YNative.create()
            val missing = try {
                updates.forEach { YNative.apply(theirs, it) }
                YNative.diff(page, YNative.stateVector(theirs))
            } finally {
                YNative.free(theirs)
            }
            if (missing.size > 2) sendEdit(missing)
        }
        greeted()
    }

    /** On a copy: only what the server accepts comes back, to everybody. */
    private fun work(sealing: LiveSealing, data: ByteArray) {
        var flags = FAILED
        var parts = List(3) { ByteArray(0) }
        val copy = YNative.create()
        try {
            val built = data[4].toInt() == 1
            // From an empty copy the page would be handed in empty.
            check(!local && (!built || synced)) { "no document to work on" }
            val from = 9 + ByteBuffer.wrap(data, 5, 4).int
            val (base, now) = data.copyOfRange(9, from).decodeToString() to data.copyOfRange(from, data.size).decodeToString()
            YNative.apply(copy, YNative.diff(page, YNative.stateVector(copy)))
            val before = YNative.stateVector(copy)
            val text = sealing.openText(now)
            val r = bringTogether(copy, if (built) sealing.openText(base) else null, text)
            parts = listOf(
                sealing.seal(YNative.diff(copy, EMPTY_STATE)),
                // Sealed again it would look like a change.
                (if (r.text == text) now else sealing.sealText(r.text)).toByteArray(),
                if (r.wrote) sealing.seal(YNative.diff(copy, before)) else ByteArray(0),
            )
            flags = if (r.full) FULL else 0
        } finally {
            YNative.free(copy)
            socket.send(frame(DONE, id, data.copyOf(4), byteArrayOf(flags.toByte()), *parts.flatMap(::sized).toTypedArray()))
            if (helping) socket.leaveHelp(this)
        }
    }

    private fun greeted() {
        settle()
        if (synced && !local) socket.pages?.opened(id)
        val at = cursor
        cursor = null
        if (at != null) point(at)
        show()
        socket.settled(this)
    }

    fun lost() {
        people = LinkedHashMap()
        state.value = state.value.copy(people = emptyList(), pending = pending)
    }

    fun close() {
        if (keeping != null) keep()
        closed = true
        telling?.cancel()
        sending?.cancel()
        socket.send(frame(CLOSE, id))
        YNative.free(page)
    }

    fun receive(kind: Int, data: ByteArray) {
        val sealed = sealing
        if (sealed != null) try {
            when (kind) {
                SEALED_SYNC -> return takeSealed(sealed, data)
                JOB -> return work(sealed, data)
                SEALED_EDIT -> {
                    val update = sealed.open(data)
                    if (local) {
                        reset()
                        return hello()
                    }
                    heardAt = System.currentTimeMillis()
                    YNative.apply(page, update)
                    return show()
                }
            }
        } catch (_: Exception) {
            // One that cannot be opened must not hold up the others.
            return
        }
        when (kind) {
            EDIT -> {
                heardAt = System.currentTimeMillis()
                YNative.apply(page, data)
                return show()
            }
            ACK -> {
                acked = max(acked, ByteBuffer.wrap(data).int)
                tell()
                return socket.settled(this)
            }
            SYNC -> {
                val told = data.copyOfRange(1, 9)
                val fresh = !told.contentEquals(epoch)
                if (fresh) { owe(); reset() }
                epoch = told
                role = data[0].toInt()
                val from = 13 + ByteBuffer.wrap(data, 9, 4).int
                // Everything still on its way is covered by the difference below.
                YNative.take(page)
                dirty = false
                acked = seq
                YNative.apply(page, data.copyOfRange(from, data.size))
                synced = true
                if (role == 2 && !fresh) {
                    val missing = YNative.diff(page, data.copyOfRange(13, from))
                    // An update without anything in it is two bytes long.
                    if (missing.size > 2) sendEdit(missing)
                }
                return greeted()
            }
            // The server still takes what is written up to here. `ROLE` tells when writing goes on.
            HOLD -> {
                flush()
                role = 1
            }
            ROLE -> {
                role = data[0].toInt()
                if (role != 2 && pending) {
                    // What was not accepted any more must not stay in the text.
                    reset()
                    show()
                    hello()
                } else if (role == 2) hello()
            }
            GONE -> {
                gone = true
                // Maybe only its encryption has changed, and this side has not heard of it yet. What the server does not have
                // stays on the device until it is in, or for when the page comes back.
                owe()
                stored = null
                unsent = false
                if (owed == null) socket.pages?.forget(id)
                reset()
                show()
                // Encryption was turned on or off, and this side has already heard of it.
                if (outdated) return hello()
            }
        }
        tell()
        socket.settled(this)
    }

    fun hear(said: JsonObject) {
        (said["full"] as? JsonObject)?.let { full = it["on"]?.jsonPrimitive?.booleanOrNull == true }
        (said["people"] as? JsonObject)?.let { m ->
            val all = m["all"]?.jsonPrimitive?.booleanOrNull == true
            val now = System.currentTimeMillis()
            if (all) people = LinkedHashMap()
            for (p in m["set"]?.jsonArray.orEmpty()) {
                val (id, name, avatar, guest) = p.jsonArray.map { it.jsonPrimitive }
                people[id.int] = Other(name.content, avatar.content, guest.boolean, people[id.int]?.cursor, people[id.int]?.wroteAt ?: 0)
            }
            for (c in m["at"]?.jsonArray.orEmpty()) {
                val (id, at) = c.jsonArray.map { it.jsonPrimitive }
                people[id.int]?.let { people[id.int] = Other(it.name, it.avatar, it.guest, at.contentOrNull, if (at.contentOrNull != null && !all && now - heardAt < WROTE_MS) now else it.wroteAt) }
            }
            for (id in m["left"]?.jsonArray.orEmpty()) people.remove(id.jsonPrimitive.int)
            state.value = state.value.copy(people = located(state.value.doc))
        }
        tell()
    }
}

/**
 * The connection to the live server: pages several people write in, their cursors, and the messages about changes.
 * [scope] must run on one thread; everything here happens on it.
 */
internal class LiveSocket(
    http: OkHttpClient,
    private val url: HttpUrl,
    val scope: CoroutineScope,
    private val on: LiveListener,
    private var name: String = "",
    /** When one last wrote here oneself. */
    val wroteAt: MutableStateFlow<Long> = MutableStateFlow(0),
    val sealingFor: (String) -> LiveKey = { LiveKey.None },
    val pages: Pages? = null,
    /** A place without a text of its own. */
    val isRoom: (String) -> Boolean = { false },
) {
    var open = false
        private set
    /** One's own number among the people. */
    var me = 0
        private set
    private var ws: WebSocket? = null
    private val docs = LinkedHashMap<String, LiveDoc>()
    private var wait = RETRY_MIN_MS
    private var retry: Job? = null
    private var opening: Job? = null
    private var stopped = false
    private val client = http.newBuilder().pingInterval(java.time.Duration.ofSeconds(25)).build()

    init { start() }

    private fun start() {
        lateinit var mine: WebSocket
        fun run(what: () -> Unit) { scope.launch { if (ws === mine) what() } }
        mine = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) = run { heard(text) }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = run { binary(bytes.toByteArray()) }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = run(::closed)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = run(::closed)
        })
        ws = mine
        opening = scope.launch {
            delay(OPENING_MS)
            mine.cancel()
        }
    }

    private fun heard(text: String) {
        val m = json.parseToJsonElement(text).jsonObject
        val ready = m["ready"] as? JsonPrimitive
        val said = (m["people"] ?: m["full"]) as? JsonObject
        when {
            ready != null -> {
                opening?.cancel()
                me = ready.int
                wait = RETRY_MIN_MS
                if (!open) {
                    open = true
                    if (name.isNotEmpty()) setName(name)
                    docs.values.toList().forEach(LiveDoc::hello)
                }
                on.ready()
            }
            m["help"] != null -> help(m.getValue("help").jsonPrimitive.content)
            said != null -> docs[said["doc"]?.jsonPrimitive?.content]?.hear(m)
            else -> on.event(m)
        }
    }

    /** Pages somebody wrote in without a connection, and maybe never opens again. */
    fun deliver(ids: List<String>) {
        for (id in ids) if (id !in docs) join(id).let { d -> scope.launch { d.read?.join(); leave(d) } }
    }

    /** Encryption was turned on or off, or a key has come: opens anew what that concerns. */
    fun resealed() { if (open) docs.values.toList().forEach { if (it.isGone || it.outdated) it.hello() } }

    /** Somebody left before their text was stored, and only somebody with the key can do it for them. */
    private fun help(id: String) {
        if (id in docs || sealingFor(id) !is LiveKey.Of) return
        val d = join(id)
        d.helping = true
        scope.launch {
            delay(HELP_MS)
            leaveHelp(d)
        }
    }
    fun leaveHelp(d: LiveDoc) {
        if (!d.helping) return
        d.helping = false
        leave(d)
    }

    private fun closed() {
        opening?.cancel()
        ws = null
        if (!open) on.refused()
        open = false
        docs.values.forEach(LiveDoc::lost)
        on.lost()
        // Not all at the same moment after the server was away.
        retry = scope.launch {
            delay((wait * Random.nextDouble(.5, 1.0)).toLong())
            start()
        }
        wait = min(wait * 2, RETRY_MAX_MS)
    }

    private fun binary(data: ByteArray) {
        val end = 2 + (data[1].toInt() and 0xff)
        docs[String(data, 2, end - 2)]?.receive(data[0].toInt(), data.copyOfRange(end, data.size))
    }

    /** Tries again at once, for example because the device is back online. */
    fun hurry() {
        if (ws != null || stopped) return
        retry?.cancel()
        wait = RETRY_MIN_MS
        start()
    }

    fun send(data: String) { if (open) ws?.send(data) }
    fun send(data: ByteString) { if (open) ws?.send(data) }

    fun setName(name: String) {
        this.name = name
        send(obj("name" to name).toString())
    }

    /** Opens a page; every call needs a `leave`. */
    fun join(id: String): LiveDoc = docs.getOrPut(id) { LiveDoc(id, this) }.also { if (it.read == null) it.read = it.begin() }.also { it.users++ }

    fun leave(d: LiveDoc) {
        d.users--
        if (d.users == 0) d.setCaret(null)
        d.flush()
        settled(d)
    }

    /** A page nobody looks at stays until everything written in it is confirmed. */
    fun settled(d: LiveDoc) {
        if (d.users > 0 || d.pending || docs[d.id] !== d) return
        docs.remove(d.id)
        d.close()
    }

    fun stop() {
        docs.values.forEach(LiveDoc::flush)
        stopped = true
        retry?.cancel()
        opening?.cancel()
        val old = ws
        ws = null
        open = false
        old?.close(1000, null)
        docs.values.forEach(LiveDoc::close)
        docs.clear()
    }
}
