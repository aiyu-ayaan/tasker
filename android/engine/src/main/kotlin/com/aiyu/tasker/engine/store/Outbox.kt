package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/**
 * Something one has done that the server does not know yet. [over] and [overTrash] say how things look with it; both
 * must do no harm when the server has it already. [send] answers with the steps that undo it.
 */
internal class Change(
    /** What it is about, for the message if the server refuses. */
    val title: String,
    val many: Int = 1,
    val over: ((Bootstrap) -> Bootstrap)? = null,
    val overTrash: ((TrashList) -> TrashList)? = null,
    /** The server says that there is no such thing (any more): then it is done all the same. */
    val fineIfGone: Boolean = true,
    /** With [title], [many] and [key] all it takes to make the change once more. */
    val works: List<Work> = emptyList(),
    /** The same each time it is sent, also after a restart: the server does it only once. */
    val key: String = newKey(),
    val send: suspend Change.() -> List<JsonObject>,
) {
    /** As it lies on the device ([keep]). */
    var raw: JsonObject? = null
    /** From an earlier start of the app: the server may have it already. */
    var restored = false
    /** What this one takes back, and the steps for that if they were known before the app started. */
    var origin: Change? = null
    var back: List<JsonObject>? = null
    /** The server did not want it; whether that becomes a question is still open. */
    var refusal: ApiException? = null
    /** The answer said everything there is to know; nothing has to be loaded. */
    var known = false
    /** Afterwards everything has to be loaded, not only the trash. */
    var reload = over != null
    var started = false
    /** The steps that undo it, once it is done. */
    var sent: List<JsonObject>? = null
}

/** Sends the changes one after another. Everything here runs on the thread of [scope]. */
internal class Outbox(
    private val scope: CoroutineScope,
    /** What is laid over the data is different now. */
    private val changed: () -> Unit,
    /** The server does not want it: it is taken out. */
    private val refused: (Change, ApiException) -> Unit,
    /** It has to wait. */
    private val held: (ApiException) -> Unit,
    /** Loads what the server has now, once everything is sent. True if that worked. */
    private val settle: suspend (List<Change>) -> Boolean,
    /** Returns when the device has [changes] as they are now. */
    private val keep: suspend () -> Unit = {},
) {
    /** Nothing leaves before one knows what the server has now: until then keys and versions are missing. */
    var ready = false
        private set

    /** In the order they were made, with those the data does not contain yet. */
    val changes = ArrayList<Change>()
    private val hurry = Channel<Unit>(Channel.CONFLATED)
    private var sending: Job? = null
    /** Waiting to try again. */
    private var stuck = false
    private class Waiter(val patient: Boolean) { val go = CompletableDeferred<Unit>() }
    private val waiting = ArrayList<Waiter>()

    /**
     * Returns when everything is sent, or when it is stuck: what then goes out by itself fails by itself.
     * [patient]: only when everything is sent, however long that takes.
     */
    suspend fun flushed(patient: Boolean = false) {
        if (stuck && !patient || changes.all { it.sent != null }) return
        Waiter(patient).also(waiting::add).go.await()
    }

    private fun free(onlyImpatient: Boolean = false) {
        val now = waiting.filter { !onlyImpatient || !it.patient }
        waiting.removeAll(now.toSet())
        now.forEach { it.go.complete(Unit) }
    }

    fun add(change: Change) {
        changes.add(change)
        changed()
        start()
    }

    private fun start() { if (ready && changes.isNotEmpty() && sending?.isActive != true) sending = scope.launch { run() } }

    fun go() {
        ready = true
        stuck = false
        start()
    }

    /** There is no connection to begin with. */
    fun hold() {
        if (ready) return
        stuck = true
        free(true)
    }

    /** What was not sent when the app ended, before everything done since. Only as long as it is not [ready]. */
    fun restore(old: List<Change>) {
        changes.removeAll { it.restored }
        changes.addAll(0, old)
    }

    /** Takes it out again. False if it is on its way already. */
    fun cancel(change: Change): Boolean {
        if (change.started) return false
        changes.remove(change)
        changed()
        return true
    }

    /** The connection is back. */
    fun hurry() { hurry.trySend(Unit) }

    fun clear() {
        sending?.cancel()
        changes.clear()
        ready = false
        stuck = false
        free()
    }

    private suspend fun run() {
        var pause = PAUSE_MS
        while (true) {
            keep()
            val next = changes.find { it.sent == null }
            if (next == null) {
                free()
                val done = changes.toList()
                if (done.isEmpty()) return
                if (settle(done)) {
                    changes.removeAll(done.toSet())
                    changed()
                }
                // What could not be loaded stays laid over until the next time.
                if (changes.all { it.sent != null }) return
                continue
            }
            next.started = true
            try {
                next.sent = next.run { send() }
                pause = PAUSE_MS
            } catch (e: ApiException) {
                // Below 300: something in between has answered, such as the sign-in page of a public network.
                if (e.status < 300 || e.status == 401 || e.status == 429 || e.status >= 502) {
                    if (pause == PAUSE_MS) held(e)
                    stuck = true
                    free(true)
                    withTimeoutOrNull(pause) { hurry.receive() }
                    stuck = false
                    pause = (pause * 2).coerceAtMost(60_000)
                } else if (e.status == 404 && next.fineIfGone) next.sent = emptyList()
                else {
                    next.reload = true
                    next.sent = emptyList()
                    changes.remove(next)
                    // Before the queue is written down without it: it may become a question.
                    refused(next, e)
                    changed()
                }
            }
        }
    }

    private companion object { const val PAUSE_MS = 2_000L }
}

/** Without this object and what goes to the trash with it; as `remove` in `src/server/repo.ts`. */
internal fun Bootstrap.without(kind: String, id: String): Bootstrap {
    fun Bootstrap.forget(ids: Set<String>) = copy(
        tasks = tasks.filter { it.id !in ids }.map { t ->
            if (t.sectionId in ids || t.deps.any { it in ids }) t.copy(sectionId = t.sectionId.takeIf { it !in ids }, deps = t.deps - ids) else t
        },
        milestones = milestones.filter { it.id !in ids }.map { m -> if (m.deps.any { it in ids }) m.copy(deps = m.deps - ids) else m },
    )
    fun tasksBelow(roots: Set<String>) = below(roots, tasks, { it.id }, { it.parentId })
    fun Bootstrap.withoutReleases(ids: Set<String>) = copy(
        releases = releases.filter { it.id !in ids }, stages = stages.filter { it.releaseId !in ids }, headings = headings.filter { it.releaseId !in ids },
        milestones = milestones.map { if (it.releaseId in ids) it.copy(releaseId = null) else it },
        tasks = tasks.map { if (it.releaseId in ids) it.copy(releaseId = null) else it },
    )
    return when (kind) {
        "task" -> forget(tasksBelow(setOf(id)))
        // Only an archived one takes its tasks along.
        "milestone" -> if (milestones.find { it.id == id }?.archivedAt != null) forget(tasksBelow(tasks.filter { it.milestoneId == id }.mapTo(HashSet()) { it.id }) + id)
            else forget(setOf(id)).run { copy(tasks = tasks.map { if (it.milestoneId == id) it.copy(milestoneId = null) else it }) }
        "group" -> copy(groups = groups.filter { it.id != id }, tasks = tasks.map { if (it.groupId == id) it.copy(groupId = null) else it })
        "release" -> withoutReleases(setOf(id))
        "mark" -> copy(marks = marks.filter { it.id != id }, tasks = tasks.map { if (it.markId == id) it.copy(markId = null) else it })
        "pillar" -> copy(pillars = pillars.filter { it.id != id }, tasks = tasks.map { if (id in it.pillars) it.copy(pillars = it.pillars - id) else it })
        "note" -> below(setOf(id), notes, { it.id }, { it.parentId }).let { gone -> copy(notes = notes.filter { it.id !in gone }) }
        "project" -> withoutReleases(releases.filter { it.projectId == id }.mapTo(HashSet()) { it.id })
            .forget((tasks.filter { it.projectId == id }.map { it.id } + milestones.filter { it.projectId == id }.map { it.id }).toSet()).run {
                copy(
                    projects = projects.filter { it.id != id }.map { if (it.parentId == id) it.copy(parentId = null) else it },
                    marks = marks.filter { it.projectId != id }, groups = groups.filter { it.projectId != id }, pillars = pillars.filter { it.projectId != id },
                    terms = terms.filter { it.projectId != id }, catalogs = catalogs.filter { it.projectId != id }, notes = notes.filter { it.projectId != id },
                )
            }
        else -> KINDS.getValue(kind).drop(this, id)
    }
}

/** What is gone in [after] (`whole`), or of what is different the fields that are (`parts`). */
@Serializable
internal class Lost(val kind: String, val id: String, val whole: JsonObject?, val parts: JsonObject)

internal fun Bootstrap.lostIn(after: Bootstrap): List<Lost> = KINDS.flatMap { (name, kind) ->
    val old = kind.of(this)
    if (old === kind.of(after)) return@flatMap emptyList()
    val now = kind.of(after).associateBy { it.id }
    old.mapNotNull { x ->
        val y = now[x.id] ?: return@mapNotNull Lost(name, x.id, kind.fields(x), JsonObject(emptyMap()))
        if (y === x) return@mapNotNull null
        val other = kind.fields(y)
        val parts = kind.fields(x).filter { (k, v) -> k != "version" && other[k] != v }
        if (parts.isEmpty()) null else Lost(name, x.id, null, JsonObject(parts))
    }
}

internal fun Bootstrap.putBack(lost: List<Lost>): Bootstrap = lost.fold(this) { b, l ->
    val kind = KINDS.getValue(l.kind)
    val there = kind.find(b, l.id)
    when {
        there != null -> if (l.parts.isEmpty()) b else kind.put(b, kind.changed(there, l.parts))
        l.whole != null -> kind.put(b, kind.read(l.whole))
        else -> b
    }
}
