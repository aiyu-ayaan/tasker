package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.canvas.CanvasRow
import com.aiyu.tasker.engine.live.Pages
import com.aiyu.tasker.engine.model.Bootstrap
import com.aiyu.tasker.engine.net.json
import com.aiyu.tasker.engine.net.obj
import com.aiyu.tasker.engine.seal.*
import kotlinx.coroutines.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.*
import java.io.File
import java.security.MessageDigest

/**
 * What stays on the device, in one folder per server and account: what the server last said (`data`), what became
 * different since (`later`), what is not sent yet (`queue`) and the opened pages. Texts of encrypted projects lie here as
 * the server has them. Their keys (`keys`) and the pages are sealed with a key of this device (`guard`), and that with one
 * the system never hands out ([Storage.shut]); without it no keys lie here. All of it is read and written in the order it was asked for, by one thread.
 * What cannot be read counts as not there. shortcut: opened pages are never thinned out; do it when somebody has thousands.
 */
@OptIn(ExperimentalCoroutinesApi::class)
internal class Copy(private val root: File?, private val storage: Storage) : Pages {
    private val io = Dispatchers.IO.limitedParallelism(1)
    private val scope = CoroutineScope(SupervisorJob() + io)
    private var dir: File? = null
    /** Whose copy is open. */
    var user: String? = null
        private set
    private val known = HashSet<String>()
    /** Pages with something in them the server has not confirmed. */
    val unsent = LinkedHashSet<String>()
    var onUnsent: () -> Unit = {}
    @Volatile override var guard: SealKey? = null
        private set

    suspend fun open(server: String, user: String) {
        close()
        this.user = user
        val name = MessageDigest.getInstance("SHA-256").digest("$server\n$user".toByteArray()).joinToString("") { "%02x".format(it) }
        val at = File(root ?: return, name)
        dir = at
        val pages = withContext(io) {
            val key = runCatching { findGuard(File(at, "guard")) }.getOrNull()
            if (dir == at) guard = key
            File(at, PAGES).list().orEmpty()
        }
        ink += withContext(io) { File(at, INK).list().orEmpty() }.filter(PLAIN::matches)
        known += pages.map { it.substringBefore('.') }
        unsent += pages.filter { it.endsWith(UNSENT) }.map { it.removeSuffix(UNSENT) }
    }

    /** One that cannot be opened just now is not replaced: pages may be sealed with it. */
    private fun findGuard(at: File): SealKey? {
        if (at.exists()) return storage.open(at.readBytes())?.let(::SealKey)
        val raw = com.aiyu.tasker.engine.seal.newKey()
        put(at, storage.shut(raw) ?: return null)
        return SealKey(raw).takeIf { at.exists() }
    }

    /** Of encrypted projects, so that they open without a connection. */
    fun keepKeys(keys: JsonObject) {
        val key = guard ?: return
        write("keys") { toBase64Url(sealBytes(key, "keys", keys.toString().toByteArray())) }
    }
    suspend fun readKeys(): JsonObject? {
        val key = guard ?: return null
        return read("keys")?.let { runCatching { json.parseToJsonElement(openBytes(key, "keys", fromBase64Url(it)).decodeToString()).jsonObject }.getOrNull() }
    }

    fun close() {
        guard = null
        dir = null
        user = null
        known.clear()
        unsent.clear()
        ink.clear()
    }

    /** Nothing of this account stays. */
    suspend fun drop() {
        val at = dir
        close()
        if (at != null) withContext(io) { at.deleteRecursively() }
    }

    suspend fun read(name: String): String? {
        val at = File(dir ?: return null, name)
        return withContext(io) { runCatching { at.readText() }.getOrNull() }
    }

    /** `make` runs on the thread that writes; null: it stays as it is. */
    fun write(name: String, make: () -> String?): Job? {
        val at = File(dir ?: return null, name)
        return scope.launch { runCatching { make()?.let { put(at, it) } } }
    }

    /** Whole or not at all: the app may end at any moment. */
    private fun put(at: File, text: String) = put(at, text.toByteArray())
    private fun put(at: File, data: ByteArray) {
        at.parentFile?.mkdirs()
        val part = File(at.path + ".part")
        part.outputStream().use { it.write(data); it.fd.sync() }
        if (!part.renameTo(at)) part.delete()
    }

    /* ---- Pages */

    /** Whether it can be opened without a connection. */
    fun has(id: String): Boolean = id in known
    override fun opened(id: String) { if (dir != null) known += id }

    override suspend fun read(id: String, waits: Boolean): JsonObject? = if (!PLAIN.matches(id)) null else
        read("$PAGES/$id${if (waits) UNSENT else ""}")?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }

    override fun keep(id: String, page: JsonObject, waits: Boolean) {
        val at = dir ?: return
        if (!PLAIN.matches(id)) return
        known += id
        if (if (waits) unsent.add(id) else unsent.remove(id)) onUnsent()
        write("$PAGES/$id${if (waits) UNSENT else ""}") { page.toString() }
        // Only once the new one is there.
        scope.launch { File(at, "$PAGES/$id${if (waits) "" else UNSENT}").delete() }
    }

    override fun forget(id: String) {
        val at = dir ?: return
        if (!PLAIN.matches(id)) return
        known -= id
        if (unsent.remove(id)) onUnsent()
        scope.launch { for (end in listOf("", UNSENT)) File(at, "$PAGES/$id$end").delete() }
    }

    /* ---- Canvases */

    /** Canvases with something on them the server does not have. */
    val ink = LinkedHashSet<String>()

    /** All of a canvas, or with `waits` only what is not sent. `sealed`: it must not lie here readable. */
    fun keepCanvas(id: String, rows: List<CanvasRow>, waits: Boolean, sealed: Boolean) {
        val at = File(dir ?: return, "${if (waits) INK else CANVAS}/$id")
        if (!PLAIN.matches(id)) return
        if (waits && (if (rows.isEmpty()) ink.remove(id) else ink.add(id))) onUnsent()
        val key = guard
        scope.launch {
            // Without a key an encrypted one stays in the memory only.
            if (rows.isEmpty() || sealed && key == null) at.delete()
            else runCatching {
                val text = json.encodeToString(ROWS, rows)
                put(at, if (key == null) text else toBase64Url(sealBytes(key, "canvas.$id", text.toByteArray())))
            }
        }
    }
    suspend fun readCanvas(id: String, waits: Boolean): List<CanvasRow>? {
        if (!PLAIN.matches(id)) return null
        val text = read("${if (waits) INK else CANVAS}/$id") ?: return null
        val key = guard
        return withContext(Dispatchers.Default) {
            runCatching { json.decodeFromString(ROWS, if (text.startsWith("[") || key == null) text else openBytes(key, "canvas.$id", fromBase64Url(text)).decodeToString()) }.getOrNull()
        }
    }

    private companion object {
        const val CANVAS = "canvas"
        const val INK = "ink"
        val ROWS = ListSerializer(CanvasRow.serializer())
        const val PAGES = "pages"
        const val UNSENT = ".unsent"
        val PLAIN = Regex("[A-Za-z0-9_-]{1,64}")
    }
}

/* ------------------------------------------------ What became different since */

/** Something the server has now, or no longer has (`now` is null). */
@Serializable
private class Later(val kind: String, val id: String, val now: JsonObject? = null)

private val LATER = ListSerializer(Later.serializer())

/** What [now] says that [then] did not, sealed. What this device has no key for stays as it was. */
internal fun Sealer.later(then: Bootstrap, now: Bootstrap): JsonElement = json.encodeToJsonElement(LATER, KINDS.flatMap { (name, kind) ->
    val list = kind.of(now)
    if (list === kind.of(then)) return@flatMap emptyList()
    val old = kind.of(then).associateBy { it.id }
    val ids = list.mapTo(HashSet()) { it.id }
    list.filter { old[it.id] !== it }.mapNotNull { x -> runCatching { Later(name, x.id, sealFor(x.id, name, kind.fields(x))) }.getOrNull() } +
        (old.keys - ids).map { Later(name, it) }
})

internal fun Bootstrap.with(later: JsonElement): Bootstrap = json.decodeFromJsonElement(LATER, later).fold(this) { b, l ->
    KINDS.getValue(l.kind).let { k -> if (l.now == null) k.drop(b, l.id) else k.put(b, k.read(l.now)) }
}

/* ------------------------------------------------------------------ The queue */

@Serializable
internal class Kept(val key: String, val title: String, val many: Int, val works: List<Work>)

private fun Sealer.sealFor(id: String?, kind: String, fields: JsonObject): JsonObject = projectOf(id)?.let { sealFields(it, kind, fields) } ?: fields

private fun Sealer.sealed(w: Work): Work = when (w) {
    is Work.Create -> {
        // What comes next may name it before the server has answered.
        learn(w.input)
        Work.Create(w.kind, sealFor(w.id, w.kind, w.input))
    }
    is Work.Edit -> w.copy(changes = sealFor(w.id, w.kind, w.changes), was = sealFor(w.id, w.kind, w.was))
    is Work.Steps -> Work.Steps(
        w.steps.map { s -> if (s.text("op") == "patch") JsonObject(s + ("changes" to sealFor(s.text("id"), s.text("kind")!!, s.getValue("changes").jsonObject))) else s },
        w.seen.mapIndexed { i, seen -> w.steps[i].let { s -> if (seen != null && s.text("op") == "patch") sealFor(s.text("id"), s.text("kind")!!, seen) else seen } },
    )
    is Work.Back -> w.copy(
        lost = w.lost.map { Lost(it.kind, it.id, it.whole?.let { x -> sealFor(it.id, it.kind, x) }, sealFor(it.id, it.kind, it.parts)) },
        // Its titles may be from anywhere. They only bridge the time until the trash is loaded.
        entries = if (any) emptyList() else w.entries,
    )
    else -> w
}

private fun JsonObject.text(key: String): String? = (get(key) as? JsonPrimitive)?.contentOrNull

/** As it may lie on the device. Throws if it holds text of an encrypted project this device has no key for. */
internal fun Sealer.keep(c: Change): JsonObject {
    val works = c.works.map(::sealed)
    val about = when (val w = c.works.firstOrNull()) {
        is Work.Create -> w.id
        is Work.Edit -> w.id
        is Work.Steps -> w.steps.firstOrNull()?.text("id")
        is Work.Place -> w.ids.firstOrNull()
        else -> null
    }
    val project = projectOf(about)
    val title = when {
        !any || about != null && project == null -> c.title
        // Of what lies in the trash nobody knows here where it was.
        else -> project?.let { p -> keyOf(p)?.let { sealText(it, p, c.title) } }.orEmpty()
    }
    return json.encodeToJsonElement(Kept.serializer(), Kept(c.key, title, c.many, works)).jsonObject
}

/** A question holds readable text of all kinds: in an encrypted project it lies here as one sealed text. */
internal fun Sealer.keep(c: Clash): JsonElement {
    val plain = json.encodeToJsonElement(Clash.serializer(), c)
    if (!any) return plain
    // What was deleted elsewhere may be unknown here by now. Then any key will do: it only has to be unreadable.
    val ids = listOf(c.id, c.mine.text("projectId")) + c.works.map { (it as? Work.Create)?.id }
    val project = ids.firstNotNullOfOrNull(::projectOf) ?: if (homeOf(c.id) != null) return plain else projects.first { keyOf(it) != null }
    return JsonPrimitive(sealText(need(project), project, plain.toString()))
}

/** `null` as long as the key is missing. */
internal fun Sealer.clash(kept: JsonElement): Clash? = runCatching {
    val open = if (kept is JsonObject) kept else kept.jsonPrimitive.content.let { t -> sealedFor(t)!!.let { json.parseToJsonElement(openWhole(need(it), it, t, words.removed)) } }
    json.decodeFromJsonElement(Clash.serializer(), open)
}.getOrNull()

/** With how far it has come. The steps to undo something stand under `undo`, which the [Sealer] leaves as it is. */
internal fun Change.record(): JsonObject? = raw?.let { r ->
    JsonObject(r + listOfNotNull(sent?.let { "sent" to obj("undo" to it) }, (origin?.sent ?: back)?.let { "back" to obj("undo" to it) },
        refusal?.let { "refused" to obj("message" to it.message, "status" to it.status) }))
}
internal fun JsonObject.undoUnder(key: String): List<JsonObject>? = (get(key) as? JsonObject)?.get("undo")?.jsonArray?.map { it.jsonObject }
