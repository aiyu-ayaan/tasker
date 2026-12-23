package com.aiyu.tasker.engine.live

import com.aiyu.tasker.engine.net.json
import com.aiyu.tasker.engine.net.obj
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

private const val SEND_MS = 40L
private const val CURSOR_MS = 100L
/** A cursor that comes this soon after an edit belongs to whoever wrote it. */
private const val WROTE_MS = 1000L
private const val RETRY_MIN_MS = 500L
private const val RETRY_MAX_MS = 15_000L
private const val OPENING_MS = 10_000L

private fun frame(kind: Int, id: String, vararg parts: ByteArray): ByteString {
    val name = id.toByteArray()
    val out = ByteBuffer.allocate(2 + name.size + parts.sumOf { it.size }).put(kind.toByte()).put(name.size.toByte()).put(name)
    parts.forEach(out::put)
    return out.array().toByteString()
}

private fun number(n: Int): ByteArray = ByteBuffer.allocate(4).putInt(n).array()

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

    val pending: Boolean get() = dirty || acked < seq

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
        socket.send(frame(EDIT, id, number(++seq), update))
        // At the end of a line the cursor stays the same while one writes; that it comes again tells who does.
        if (cursor != null) tellCursor()
    }

    override fun setCaret(caret: Caret?) {
        val doc = state.value.doc
        if (closed || doc == null) return
        this.caret = caret
        val line = caret?.let { c -> linesOf(doc).firstOrNull { it.path == c.path } }
        point(if (caret == null || line == null) null else YNative.cursor(page, caret.path.toIntArray(), Edits.toDocOffset(line, caret.offset)))
    }

    override fun setPlace(at: String) { if (!closed) point(at) }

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
    }

    /** The connection stands. */
    fun hello() {
        gone = false
        socket.send(frame(OPEN, id, epoch, YNative.stateVector(page)))
    }

    fun lost() {
        people = LinkedHashMap()
        state.value = state.value.copy(people = emptyList(), pending = pending)
    }

    fun close() {
        closed = true
        telling?.cancel()
        sending?.cancel()
        socket.send(frame(CLOSE, id))
        YNative.free(page)
    }

    fun receive(kind: Int, data: ByteArray) {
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
                if (fresh) reset()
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
                    if (missing.size > 2) socket.send(frame(EDIT, id, number(++seq), missing))
                }
                val at = cursor
                cursor = null
                if (at != null) point(at)
                show()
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
                reset()
                show()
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
            said != null -> docs[said["doc"]?.jsonPrimitive?.content]?.hear(m)
            else -> on.event(m)
        }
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
    fun join(id: String): LiveDoc = docs.getOrPut(id) { LiveDoc(id, this).also { if (open) it.hello() } }.also { it.users++ }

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
