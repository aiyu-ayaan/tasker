package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
    val send: suspend Change.() -> List<JsonObject>,
) {
    /** Afterwards everything has to be loaded, not only the trash. */
    var reload = over != null
    var started = false
    val undo = CompletableDeferred<List<JsonObject>>()
}

/** Sends the changes one after another. Everything here runs on the thread of [scope]. */
internal class Outbox(
    private val scope: CoroutineScope,
    private val writing: Mutex,
    /** What is laid over the data is different now. */
    private val changed: () -> Unit,
    /** The server does not want it: it is taken out. */
    private val refused: (Change, ApiException) -> Unit,
    /** It has to wait. */
    private val held: (ApiException) -> Unit,
    /** Loads what the server has now, once everything is sent. True if that worked. */
    private val settle: suspend (List<Change>) -> Boolean,
) {
    /** In the order they were made, with those the data does not contain yet. */
    val changes = ArrayList<Change>()
    private val hurry = Channel<Unit>(Channel.CONFLATED)
    private var sending: Job? = null

    fun add(change: Change) {
        changes.add(change)
        changed()
        if (sending?.isActive != true) sending = scope.launch { run() }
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
    }

    private suspend fun run() {
        var pause = PAUSE_MS
        while (true) {
            val next = changes.find { !it.undo.isCompleted }
            if (next == null) {
                val done = changes.toList()
                if (done.isEmpty()) return
                if (settle(done)) {
                    changes.removeAll(done.toSet())
                    changed()
                }
                // What could not be loaded stays laid over until the next time.
                if (changes.all { it.undo.isCompleted }) return
                continue
            }
            next.started = true
            try {
                next.undo.complete(writing.withLock { next.run { send() } })
                pause = PAUSE_MS
            } catch (e: ApiException) {
                // Below 300: something in between has answered, such as the sign-in page of a public network.
                if (e.status < 300 || e.status == 401 || e.status == 429 || e.status >= 502) {
                    if (pause == PAUSE_MS) held(e)
                    withTimeoutOrNull(pause) { hurry.receive() }
                    pause = (pause * 2).coerceAtMost(60_000)
                } else if (e.status == 404 && next.fineIfGone) next.undo.complete(emptyList())
                else {
                    next.reload = true
                    next.undo.complete(emptyList())
                    changes.remove(next)
                    changed()
                    refused(next, e)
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
    fun <T> below(roots: Set<String>, all: List<T>, idOf: (T) -> String, parentOf: (T) -> String?): Set<String> {
        val kids = all.groupBy(parentOf)
        val found = LinkedHashSet<String>()
        fun add(x: String) { if (found.add(x)) kids[x]?.forEach { add(idOf(it)) } }
        roots.forEach(::add)
        return found
    }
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

/** What is gone or different in [after]. */
internal fun Bootstrap.lostIn(after: Bootstrap): List<Pair<String, Entity>> = KINDS.flatMap { (name, kind) ->
    val now = kind.of(after).associateBy { it.id }
    kind.of(this).filter { now[it.id] !== it }.map { name to it }
}

internal fun Bootstrap.putBack(lost: List<Pair<String, Entity>>): Bootstrap = lost.fold(this) { b, (name, x) -> KINDS.getValue(name).put(b, x) }
