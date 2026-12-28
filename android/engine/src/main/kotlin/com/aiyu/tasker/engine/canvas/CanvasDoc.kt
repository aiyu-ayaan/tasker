package com.aiyu.tasker.engine.canvas

import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.ownId
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** `null`: gone. */
typealias Edit = Map<String, CanvasItem?>

fun itemId(): String = ownId("canvas")

/** Where a canvas comes from and goes to. */
internal interface CanvasHost {
    val scope: CoroutineScope
    /** The server does not have it yet: there is only what is here. */
    fun isNew(id: String): Boolean
    /** It is encrypted, and the key is missing. */
    fun locked(id: String): Boolean
    suspend fun load(id: String): List<CanvasRow>
    suspend fun send(id: String, items: List<CanvasRow>, text: String?)
    suspend fun kept(id: String, waits: Boolean): List<CanvasRow>?
    fun keep(id: String, rows: List<CanvasRow>, waits: Boolean)
    fun failed(e: ApiException)
}

/**
 * What lies on a canvas, on this device: shown at once, kept here, and sent a moment later. Of an item that was changed
 * here and there, the change that arrives last at the server counts. Port of `src/client/canvas/doc.ts`; runs on one thread.
 */
class CanvasDoc internal constructor(val id: String, private val host: CanvasHost, private val over: (CanvasDoc) -> Unit) {
    enum class State { Loading, Ready, Locked, Failed }
    private class Step(val before: Edit, val after: Edit)

    private val all = HashMap<String, CanvasItem>()
    val items: Map<String, CanvasItem> get() = all
    /** What is being drawn, moved or rubbed out right now. */
    private var draft: Edit = emptyMap()
    /** As they are stored, also those this version cannot read. */
    private val rows = LinkedHashMap<String, String>()
    private val pending = LinkedHashMap<String, String?>()
    private val done = ArrayDeque<Step>()
    private val undone = ArrayDeque<Step>()
    private var users = 0
    private var timer: Job? = null
    private var sending: Job? = null
    private var keeping: Job? = null
    private var text: String? = null
    private var shown: List<Pair<String, CanvasItem>>? = null
    /** Counts what came or went while the whole canvas is on its way here: that is older then. */
    private var news = 0
    private val boxes = java.util.WeakHashMap<CanvasItem, Box>()

    private val count = MutableStateFlow(0)
    /** Counted up with every change. */
    val version: StateFlow<Int> get() = count
    var state = State.Loading
        private set
    val unsent: Boolean get() = pending.isNotEmpty()

    private val started = host.scope.launch(start = CoroutineStart.LAZY) {
        host.kept(id, true)?.forEach { if (it.id !in pending) pending[it.id] = it.data }
        host.kept(id, false)?.let { take(it) }
        fetch()
        if (pending.isNotEmpty()) soon(0)
    }

    internal fun join() = apply {
        users++
        started.start()
    }
    /** Every [Tasker.joinCanvas][com.aiyu.tasker.engine.store.Tasker.joinCanvas] needs one. */
    fun leave() {
        if (--users > 0) return
        host.scope.launch {
            started.join()
            flush()
            // Somebody may have come back; what could not be sent is tried again as long as the app is open.
            if (users > 0 || unsent) return@launch
            timer?.cancel()
            if (keeping?.isActive == true) keepAll(0)
            over(this@CanvasDoc)
        }
    }

    private fun changed() {
        shown = null
        count.value++
    }

    /** From the lowest to the uppermost, with what is being changed right now. */
    val list: List<Pair<String, CanvasItem>>
        get() = shown ?: run {
            val now = if (draft.isEmpty()) all else HashMap(all).also { m -> for ((k, v) in draft) if (v == null) m.remove(k) else m[k] = v }
            now.map { it.toPair() }.sortedWith(compareBy<Pair<String, CanvasItem>> { it.second.z }.thenBy { it.first })
        }.also { shown = it }
    val top: Double get() = (list.lastOrNull()?.second?.z ?: 0.0).coerceAtLeast(0.0) + 1
    /** [com.aiyu.tasker.engine.canvas.boxOf], remembered for as long as the item is there. */
    fun boxOf(i: CanvasItem): Box = if (i is Ink) boxes.getOrPut(i) { com.aiyu.tasker.engine.canvas.boxOf(i) } else com.aiyu.tasker.engine.canvas.boxOf(i)

    /* ---- Changing */

    /** Shows it without keeping it. */
    fun preview(edit: Edit) {
        draft = edit
        changed()
    }

    /** One step that can be undone. */
    fun edit(after: Edit) {
        draft = emptyMap()
        if (after.isEmpty()) return changed()
        done.addLast(Step(after.keys.associateWith { all[it] }, after))
        if (done.size > MAX_UNDO) done.removeFirst()
        undone.clear()
        write(after)
    }
    val canUndo: Boolean get() = done.isNotEmpty()
    val canRedo: Boolean get() = undone.isNotEmpty()
    fun undo() { val s = done.removeLastOrNull() ?: return; undone.addLast(s); write(s.before) }
    fun redo() { val s = undone.removeLastOrNull() ?: return; done.addLast(s); write(s.after) }

    private fun write(edit: Edit) {
        for ((id, item) in edit) {
            val data = item?.let(::writeItem)
            put(id, data, item)
            pending.remove(id)
            pending[id] = data
        }
        changed()
        keepPending()
        soon(SEND_MS)
    }
    private fun put(id: String, data: String?, item: CanvasItem?) {
        if (data == null) rows.remove(id) else rows[id] = data
        if (item == null) all.remove(id) else all[id] = item
    }

    /* ---- Keeping */

    private fun keepPending() = host.keep(id, pending.map { CanvasRow(it.key, it.value) }, true)
    /** Not after each stroke: the server has them, and a large canvas takes a while to write. */
    private fun keepAll(ms: Long = KEEP_MS) {
        keeping?.cancel()
        if (state != State.Ready) return
        if (ms == 0L) return host.keep(id, rows.map { CanvasRow(it.key, it.value) }, false)
        keeping = host.scope.launch { delay(ms); host.keep(id, rows.map { CanvasRow(it.key, it.value) }, false) }
    }

    /* ---- Coming and going */

    /** The whole canvas as the server has it; what waits here lies on top. */
    private suspend fun take(came: List<CanvasRow>) {
        // Those that did not change stay the same objects, so that nothing about them has to be found out again.
        val known = HashMap(rows)
        val old = HashMap(all)
        val read = withContext(Dispatchers.Default) { came.associate { r -> r.id to (if (known[r.id] == r.data && r.id in old) old[r.id] else r.data?.let(::readItem)) } }
        rows.clear()
        all.clear()
        for (r in came) put(r.id, r.data, read[r.id])
        for ((id, data) in pending) put(id, data, data?.let(::readItem))
        state = if (host.locked(id)) State.Locked else State.Ready
        changed()
    }

    internal suspend fun fetch() {
        if (host.isNew(id)) return take(emptyList())
        try {
            var before: Int
            var tries = 0
            do {
                before = news
                val came = host.load(id)
                if (before == news || tries == 2) take(came)
            } while (before != news && tries++ < 2)
            keepAll()
        } catch (e: ApiException) {
            if (state == State.Ready) return
            state = if (unanswered(e)) State.Loading else State.Failed
            changed()
        }
    }

    /** From somebody else. `null`: too much to say, so it is loaded. */
    internal fun heard(items: List<CanvasRow>?) {
        news++
        if (items == null) { host.scope.launch { fetch() }; return }
        if (state != State.Ready) return
        // What waits here arrives later, so it counts.
        for (r in items) if (r.id !in pending) put(r.id, r.data, r.data?.let(::readItem))
        changed()
        keepAll()
    }

    private fun soon(ms: Long) {
        timer?.cancel()
        timer = host.scope.launch { delay(ms); timer = null; flush() }
    }
    internal suspend fun flush() {
        (sending?.takeIf { it.isActive } ?: host.scope.launch { send() }.also { sending = it }).join()
    }
    private suspend fun send() {
        // The words come from all of it, so it has to be there first.
        if (unsent && state != State.Ready) fetch()
        if (unsent && state != State.Ready) {
            if (state == State.Loading) soon(AGAIN_MS)
            return
        }
        while (unsent) {
            val batch = ArrayList<CanvasRow>()
            var chars = 0
            for ((id, data) in pending) {
                if (batch.size == MAX_ITEMS || batch.isNotEmpty() && chars + (data?.length ?: 0) > MAX_CHARS) break
                batch += CanvasRow(id, data)
                chars += data?.length ?: 0
            }
            // Changed again while it was on its way, it goes once more.
            fun sent() { for (r in batch) if (pending.containsKey(r.id) && pending[r.id] == r.data) pending.remove(r.id) }
            val words = canvasText(all.values)
            try {
                host.send(id, batch, words.takeIf { it != text })
                text = words
                news++
            } catch (e: ApiException) {
                if (unanswered(e) || e.status == 401 || e.status == 429) return soon(AGAIN_MS)
                // It will never be taken: shown is again what the server has.
                host.failed(e)
                sent()
                done.clear()
                undone.clear()
                keepPending()
                return fetch()
            }
            sent()
            keepPending()
        }
        keepAll()
    }

    /** The server was not reached, or something in between has answered. */
    private fun unanswered(e: ApiException) = e.status < 300 || e.status >= 500

    private companion object {
        const val SEND_MS = 350L
        const val AGAIN_MS = 5_000L
        const val KEEP_MS = 3_000L
        /** As much as goes in one request. The server takes 2000 items and 64 MB. */
        const val MAX_ITEMS = 500
        const val MAX_CHARS = 4_000_000
        const val MAX_UNDO = 200
    }
}
