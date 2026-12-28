package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.logic.mergeText
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.*
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.security.SecureRandom
import java.time.Instant

/**
 * What one does, as plain data: it can be drawn over what is known, sent later and sent again. The counterpart of
 * `src/client/work.ts`; the rules are the same.
 */
@Serializable
internal sealed interface Work {
    /** The id is made here, so that what comes next can name the new thing before the server knows it. */
    @Serializable @SerialName("create")
    data class Create(val kind: String, val input: JsonObject) : Work {
        val id: String get() = input.str("id")!!
    }

    /** `was`: what the changed fields said when one changed them. */
    @Serializable @SerialName("edit")
    data class Edit(val kind: String, val id: String, val changes: JsonObject, val was: JsonObject) : Work

    /** `seen`: for each step what its fields said when one made it. */
    @Serializable @SerialName("steps")
    data class Steps(val steps: List<JsonObject>, val seen: List<JsonObject?>) : Work

    /** Several tasks to one place, in this order. */
    @Serializable @SerialName("place")
    data class Place(val ids: List<String>, val target: JsonObject, val seen: List<JsonObject?>) : Work

    /** What the works before it put into the trash goes from there, for good. */
    @Serializable @SerialName("purge")
    data object Purge : Work

    /** An entry of the trash comes back. */
    @Serializable @SerialName("restore")
    data class Restore(val trashId: String) : Work

    /** Entries go out of the trash, for good. */
    @Serializable @SerialName("empty")
    data class Empty(val trashIds: List<String>) : Work

    /** Takes back the change `made`, `lost` and `entries` tell of. `trash`: nothing but the trash was touched by it. */
    @Serializable @SerialName("back")
    data class Back(val made: List<Pair<String, String>>, val lost: List<Lost>, val entries: List<TrashEntry>, val trash: Boolean) : Work
}

private fun JsonObject.str(key: String): String? = (get(key) as? JsonPrimitive)?.contentOrNull

internal fun nameOf(fields: JsonObject): String? = fields.str("title") ?: fields.str("name") ?: fields.str("term")

/** These and everything under them. */
internal fun <T> below(roots: Collection<String>, all: List<T>, idOf: (T) -> String, parentOf: (T) -> String?): Set<String> {
    val kids = all.groupBy(parentOf)
    val found = LinkedHashSet<String>()
    fun add(x: String) { if (found.add(x)) kids[x]?.forEach { add(idOf(it)) } }
    roots.forEach(::add)
    return found
}

private fun Bootstrap.tasksBelow(roots: Collection<String>) = below(roots, tasks, { it.id }, { it.parentId })

private fun find(b: Bootstrap, kind: String, id: String): Entity? = KINDS.getValue(kind).find(b, id)

internal fun pick(o: JsonObject, keys: Collection<String>): JsonObject = JsonObject(keys.associateWith { o[it] ?: JsonNull })

/* ---------------------------------------------------------------- Drawing */

private fun <T> after(list: List<T>, order: (T) -> Double): Double = (list.maxOfOrNull(order) ?: -1.0).coerceAtLeast(-1.0) + 1

/** A new thing as the server will most likely make it. `version` 0: the server does not have it yet. */
private fun fresh(b: Bootstrap, kind: String, given: JsonObject): JsonObject {
    // What is null is left to the default.
    val input = given.filterValues { it !is JsonNull }
    val project = input["projectId"]?.jsonPrimitive?.content
    val release = input["releaseId"]?.jsonPrimitive?.content
    val common = obj("version" to 0, "ref" to 0, "projectId" to "")
    fun made(vararg more: Pair<String, Any?>): JsonObject = JsonObject(common + obj(*more) + input)
    return when (kind) {
        "task" -> {
            val up = b.tasks.find { it.id == given.str("parentId") }
            val milestone = if (up == null) given.str("milestoneId") else null
            val group = if (up == null) given.str("groupId") else null
            val doc = up?.doc ?: (given["doc"]?.jsonPrimitive?.booleanOrNull == true)
            val beside = b.tasks.filter {
                when {
                    up != null -> it.parentId == up.id
                    milestone != null -> it.milestoneId == milestone
                    group != null -> it.groupId == group
                    else -> it.projectId == project
                }
            }
            JsonObject(
                made("order" to after(beside) { it.order }) + obj(
                    "parentId" to up?.id, "milestoneId" to milestone, "groupId" to group, "doc" to doc,
                    "maturity" to if (doc) input["maturity"] ?: "idee" else null,
                    "doneAt" to if (given.str("status") == "done") Instant.now().toString() else null,
                ),
            )
        }
        "milestone" -> b.milestones.filter { it.projectId == project }.let { list ->
            made("planned" to (release != null), "order" to after(list) { it.order }, "qorder" to after(list) { it.qorder })
        }
        "release" -> made("order" to after(b.releases.filter { it.projectId == project }) { it.order })
        "stage" -> made("releaseId" to "", "order" to after(b.stages.filter { it.releaseId == release }) { it.order })
        "heading" -> made("releaseId" to "", "order" to after(b.headings.map { it.order } + b.tasks.map { it.changelogOrder }) { it })
        "project" -> made("color" to "#6fa896", "order" to after(b.projects) { it.order })
        "group" -> made("order" to after(b.groups.filter { it.projectId == project }) { it.order })
        "mark" -> made("order" to after(b.marks.filter { it.projectId == project }) { it.order })
        "pillar" -> made("order" to after(b.pillars.filter { it.projectId == project }) { it.order })
        "note" -> made("order" to after(b.notes.filter { it.projectId == project }) { it.order }, "updatedAt" to Instant.now().toString())
        else -> made()
    }
}

/** What the server changes along with it. */
private fun along(b: Bootstrap, kind: String, now: Entity, changes: JsonObject): JsonObject {
    val status = changes.str("status")
    val x = now as? Item
    val was = x?.status?.name?.lowercase()
    val done = if (status != null && x != null && status != was) obj("doneAt" to if (status == "done") Instant.now().toString() else null) else JsonObject(emptyMap())
    if (now !is Task) return done
    val more = LinkedHashMap<String, JsonElement>(done)
    // Whoever gets to work queues up at the end of "now".
    if (status == "progress" && was != "progress" && "playOrder" !in changes) {
        more["playOrder"] = JsonPrimitive((b.tasks.filter { it.projectId == now.projectId }.maxOfOrNull { it.playOrder } ?: 0.0).coerceAtLeast(0.0) + 1)
    }
    // What is in work or done is no longer "up next".
    if ((status == "progress" || status == "done") && "upNext" !in changes) more["upNext"] = JsonPrimitive(false)
    return JsonObject(more)
}

private fun edited(b: Bootstrap, kind: String, id: String, changes: JsonObject): Bootstrap {
    val now = find(b, kind, id) ?: return b
    val k = KINDS.getValue(kind)
    val next = k.put(b, k.changed(now, along(b, kind, now, changes) + changes))
    val project = changes.str("projectId")
    if (kind != "milestone" || project == null) return next
    // Its tasks come along into the other project.
    val inside = b.tasksBelow(b.tasks.filter { it.milestoneId == id }.map { it.id })
    return next.copy(tasks = next.tasks.map { if (it.id in inside) it.copy(projectId = project) else it })
}

/** Puts tasks somewhere else, side by side; as `move` and `placeTogether` in `src/server/repo.ts`. */
private fun placed(b: Bootstrap, ids: List<String>, target: JsonObject): Bootstrap {
    val known = ids.filter { id -> b.tasks.any { it.id == id } }
    val first = known.firstOrNull() ?: return b
    val parentId = target.str("parentId")
    // Not into itself: the server refuses that, and here it would be a circle.
    if (parentId != null && parentId in b.tasksBelow(known)) return b
    val milestoneId = if (parentId != null) null else target.str("milestoneId")
    val groupId = if (parentId != null || milestoneId != null) null else target.str("groupId")
    val up = b.tasks.find { it.id == parentId }?.projectId ?: b.milestones.find { it.id == milestoneId }?.projectId ?: b.groups.find { it.id == groupId }?.projectId
    val goal = up ?: target.str("projectId")
    val inside = b.tasksBelow(known)
    val order = target["order"]?.jsonPrimitive?.doubleOrNull
    val tasks = b.tasks.map { t ->
        if (t.id !in inside) return@map t
        val projectId = goal ?: t.projectId
        if (t.id !in known) return@map if (projectId == t.projectId) t else t.copy(projectId = projectId)
        val doc = target["doc"]?.jsonPrimitive?.booleanOrNull ?: t.doc
        val kept = t.releaseId.takeIf { projectId == t.projectId }
        val releaseId = if (parentId != null || milestoneId != null || doc) null else if ("releaseId" !in target) kept else target.str("releaseId")
        t.copy(parentId = parentId, milestoneId = milestoneId, groupId = groupId, projectId = projectId, doc = doc, releaseId = releaseId, order = order ?: t.order)
    }
    val index = target["index"]?.jsonPrimitive?.intOrNull ?: (if (ids.size > 1) Int.MAX_VALUE else null) ?: return b.copy(tasks = tasks)
    val at = tasks.first { it.id == first }
    val beside = tasks.filter { t ->
        t.id !in known && t.archivedAt == null && t.parentId == parentId && t.milestoneId == milestoneId && t.groupId == groupId &&
            (parentId != null || milestoneId != null || groupId != null || t.projectId == at.projectId && t.doc == at.doc)
    }.sortedBy { it.order }.map { it.id }.toMutableList()
    beside.addAll(index.coerceIn(0, beside.size), known)
    val places = beside.withIndex().associate { (i, id) -> id to i.toDouble() }
    return b.copy(tasks = tasks.map { t -> places[t.id]?.let { t.copy(order = it) } ?: t })
}

private fun stepped(b: Bootstrap, s: JsonObject): Bootstrap {
    val id = s.str("id").orEmpty()
    val kind = s.str("kind").orEmpty()
    return when (s.str("op")) {
        "patch" -> edited(b, kind, id, s.getValue("changes").jsonObject)
        "move" -> placed(b, listOf(id), s.getValue("target").jsonObject)
        "archive" -> {
            // An archived milestone takes its tasks along, one in the trash does not.
            val m = if (kind == "milestone") b.milestones.find { it.id == id } else null
            (if (m != null) KINDS.getValue(kind).put(b, m.copy(archivedAt = "now")) else b).without(kind, id)
        }
        "trash", "purge" -> b.without(kind, id)
        "outline" -> {
            val above = ArrayList<String>()
            val filled = HashMap<String?, Int>()
            val row = s.getValue("rows").jsonArray.map { it.jsonObject }.associate { r ->
                val level = r.getValue("level").jsonPrimitive.int
                while (above.size >= level) above.removeAt(above.lastIndex)
                val parent = above.lastOrNull()
                above.add(r.str("id")!!)
                val order = filled.getOrDefault(parent, 0)
                filled[parent] = order + 1
                r.str("id")!! to (parent to order)
            }
            b.copy(tasks = b.tasks.map { t -> row[t.id]?.let { (parent, order) -> t.copy(parentId = parent, order = order.toDouble()) } ?: t })
        }
        // Only the server knows what comes back.
        else -> b
    }
}

/** How things look with it. Does no harm if the server has it already. */
internal fun draw(b: Bootstrap, w: Work): Bootstrap = when (w) {
    is Work.Create -> if (find(b, w.kind, w.id) != null) b else KINDS.getValue(w.kind).let { k ->
        val next = k.put(b, k.read(fresh(b, w.kind, w.input)))
        if (w.kind == "project") next.copy(access = next.access + (w.id to ProjectAccess("owner"))) else next
    }
    is Work.Edit -> edited(b, w.kind, w.id, w.changes)
    is Work.Steps -> w.steps.fold(b, ::stepped)
    is Work.Place -> placed(b, w.ids, w.target)
    is Work.Back -> w.made.fold(b.putBack(w.lost)) { x, (kind, id) -> KINDS.getValue(kind).drop(x, id) }
    // What was in the trash only the server knows.
    Work.Purge, is Work.Restore, is Work.Empty -> b
}

/** What these take out of the trash. */
internal fun fromTrash(works: List<Work>): Set<String> = works.flatMapTo(HashSet()) {
    when (it) {
        is Work.Restore -> listOf(it.trashId)
        is Work.Empty -> it.trashIds
        else -> emptyList()
    }
}

/* ---------------------------------------------------------------- Sending */

private val PLACE = listOf("parentId", "milestoneId", "groupId", "projectId")
/** Where something stands among others: whoever moves last decides. */
internal val ORDERS = setOf("order", "qorder", "playOrder", "changelogOrder")
internal val LISTS = setOf("tags", "deps", "pillars")

internal fun same(a: JsonElement?, b: JsonElement?): Boolean = (a ?: JsonNull) == (b ?: JsonNull)

private fun fieldsOf(b: Bootstrap, s: JsonObject): JsonObject? {
    val op = s.str("op")
    if (op != "patch" && op != "move") return null
    val kind = if (op == "move") "task" else s.str("kind")!!
    val now = find(b, kind, s.str("id")!!) ?: return null
    return pick(KINDS.getValue(kind).fields(now), if (op == "move") PLACE else s.getValue("changes").jsonObject.keys - ORDERS)
}

internal fun stepsOf(b: Bootstrap, steps: List<JsonObject>): Work.Steps = Work.Steps(steps, steps.map { fieldsOf(b, it) })

private fun moveStep(id: String, version: Int, target: JsonObject) = obj("op" to "move", "id" to id, "version" to version, "target" to target)

internal fun placeOf(b: Bootstrap, ids: List<String>, target: JsonObject): Work.Place =
    Work.Place(ids, target, ids.map { fieldsOf(b, moveStep(it, 1, target)) })

internal fun editOf(b: Bootstrap, kind: String, id: String, changes: Map<String, JsonElement>): Work.Edit =
    Work.Edit(kind, id, JsonObject(changes), pick(find(b, kind, id)?.let { KINDS.getValue(kind).fields(it) } ?: JsonObject(emptyMap()), changes.keys))

/** The message of the refusal when somebody else changed the same thing in the meantime; the app has the words. */
internal const val CLASH = "clash"
private fun clash() = ApiException(CLASH, 409)

/** With the versions the server has now. What was changed besides does not matter, the same field does. */
private fun current(base: Bootstrap, steps: List<JsonObject>, seen: List<JsonObject?>): List<JsonObject> {
    val before = HashMap<String, Int>()
    return steps.mapIndexedNotNull { i, s ->
        val op = s.str("op")
        // Of several, those that are gone already must not stop the others. One alone may lie in the archive.
        if (steps.size > 1 && (op == "trash" || op == "archive") && find(base, s.str("kind")!!, s.str("id")!!) == null) return@mapIndexedNotNull null
        if (op != "patch" && op != "move") return@mapIndexedNotNull s
        val kind = if (op == "move") "task" else s.str("kind")!!
        val id = s.str("id")!!
        val now = find(base, kind, id)
        val was = seen.getOrNull(i)
        if (now == null || was == null) return@mapIndexedNotNull s
        val fields = KINDS.getValue(kind).fields(now)
        val wanted = s.getValue(if (op == "move") "target" else "changes").jsonObject
        if (was.keys.any { !same(fields[it], was[it]) && !same(fields[it], wanted[it]) }) throw clash()
        val earlier = before.getOrDefault(id, 0)
        before[id] = earlier + 1
        JsonObject(s + ("version" to JsonPrimitive(now.version + earlier)))
    }
}

internal class Rebased(val changes: JsonObject, val lost: Boolean)

/** One's own change on top of what the thing says now. */
internal fun rebase(now: JsonObject, was: JsonObject, changes: JsonObject): Rebased {
    val next = LinkedHashMap<String, JsonElement>(changes)
    var lost = false
    for ((k, mine) in changes) {
        if (k in ORDERS || same(now[k], was[k]) || same(now[k], mine)) continue
        if (k == "desc") {
            val merged = mergeText(was.str(k).orEmpty(), changes.str(k).orEmpty(), now.str(k).orEmpty())
            next[k] = JsonPrimitive(merged.text)
            lost = lost || merged.lost
        } else if (k in LISTS) {
            val (theirs, before, ours) = listOf(now[k], was[k], mine).map { (it as? JsonArray).orEmpty().toList() }
            next[k] = JsonArray(theirs.filter { it in ours || it !in before } + ours.filter { it !in before && it !in theirs })
        } else throw clash()
    }
    return Rebased(JsonObject(next), lost)
}

/**
 * `reload`: the server may have changed more than it said. `lost`: texts somebody else wrote in at the same place.
 * `restored`: what came out of the trash, with `kind` and `id`.
 */
internal class Performed(var undo: List<JsonObject> = emptyList(), var reload: Boolean = false, val lost: MutableList<Clash> = ArrayList(), var restored: JsonObject? = null)

private const val TRIES = 5

private fun JsonElement.undoSteps(): List<JsonObject> = jsonObject["undo"]?.jsonArray.orEmpty().map { it.jsonObject }

/**
 * Sends the works of one change one after another. Safe to call again after a lost connection: `key` stays the same, so
 * the server only answers for what it has done already. `base` is what the server last said.
 */
internal suspend fun perform(works: List<Work>, key: String, net: Http, base: () -> Bootstrap?, know: ((Bootstrap) -> Bootstrap) -> Unit): Performed {
    val out = Performed()

    /** Takes over what somebody else changed in between, and tries again on top of it. */
    suspend fun <T> insist(send: suspend (Bootstrap) -> T): T {
        var i = 1
        while (true) {
            val boot = base() ?: throw clash()
            try {
                return send(boot)
            } catch (e: ApiException) {
                val theirs = e.current as? JsonObject
                val id = theirs?.str("id")
                val kind = id?.let { KINDS.keys.find { k -> find(boot, k, id) != null } }
                if (e.status != 409 || theirs == null || kind == null || i == TRIES || find(boot, kind, id)?.version == theirs["version"]?.jsonPrimitive?.intOrNull) throw e
                know { b -> KINDS.getValue(kind).let { it.put(b, it.read(theirs)) } }
                i++
            }
        }
    }

    /** Not in the active stock: archived there, or gone. No thing has this version, so the server answers with what it has. */
    suspend fun archived(w: Work.Edit): Entity = try {
        net.send("PATCH", "/api/kind/${w.kind}/${part(w.id)}", obj("version" to Int.MAX_VALUE, "changes" to JsonObject(emptyMap())), queued = true)
        throw clash()
    } catch (e: ApiException) {
        KINDS.getValue(w.kind).read(e.current ?: throw if (e.status == 404) clash() else e)
    }

    /** Takes over what several steps did, with the versions the server names. */
    fun stepsDone(w: Work, undo: List<JsonObject>) = know { b ->
        undo.fold(draw(b, w)) { x, s ->
            val kind = when (s.str("op")) { "move" -> "task"; "patch" -> s.str("kind"); else -> null }
            val now = kind?.let { find(x, it, s.str("id")!!) }
            val version = s["version"]?.jsonPrimitive?.intOrNull
            if (kind == null || now == null || version == null) x
            else KINDS.getValue(kind).let { it.put(x, it.changed(now, mapOf("version" to JsonPrimitive(maxOf(now.version, version))))) }
        }
    }

    for ((i, w) in works.withIndex()) {
        val part = "$key-$i"
        when (w) {
            is Work.Create -> {
                try {
                    val made = net.send("POST", "/api/kind/${w.kind}", w.input, part)
                    know { b -> KINDS.getValue(w.kind).let { it.put(b, it.read(made)) } }
                } catch (e: ApiException) {
                    // An id of one's own that exists already: it arrived the first time.
                    if (e.status != 409) throw e
                    out.reload = true
                }
                out.undo = listOf(obj("op" to "purge", "kind" to w.kind, "id" to w.id)) + out.undo
                // A project brings its marks along, a release its channels; a section may land on another level.
                out.reload = out.reload || w.kind in setOf("project", "release", "stage", "milestone") || w.kind == "task" && w.input.str("parentId") != null
            }
            is Work.Edit -> {
                val k = KINDS.getValue(w.kind)
                val active = base()?.let { k.find(it, w.id) } != null
                val (was, now) = insist { boot ->
                    val was = find(boot, w.kind, w.id) ?: archived(w)
                    val mine = rebase(k.fields(was), w.was, w.changes)
                    val now = k.read(net.send("PATCH", "/api/kind/${w.kind}/${part(w.id)}", obj("version" to was.version, "changes" to mine.changes), part))
                    if (mine.lost) {
                        val name = nameOf(k.fields(was)).orEmpty()
                        out.lost += textClash(w.kind, w.id, name, w.was.str("desc").orEmpty(), w.changes.str("desc").orEmpty(), k.fields(was).str("desc").orEmpty())
                    }
                    was to now
                }
                // What lies in the archive does not belong into the active stock.
                know { if (active) k.put(it, now) else it }
                val status = "status" in w.changes
                out.reload = out.reload || !active ||
                    // The status of a subtask can take that of the tasks above along.
                    status && (now as? Task)?.parentId != null ||
                    // Release stamps of other tasks can go along.
                    w.kind == "stage" || w.kind == "release" || w.kind == "milestone" && listOf("status", "releaseId", "projectId").any { it in w.changes }
                // With the status the place in play comes back, too.
                val back = w.changes.keys + if (w.kind == "task" && status) setOf("playOrder", "upNext") else emptySet()
                out.undo = listOf(obj("op" to "patch", "kind" to w.kind, "id" to w.id, "version" to now.version, "changes" to pick(k.fields(was), back))) + out.undo
            }
            is Work.Steps -> {
                val undo = insist { boot ->
                    val steps = current(boot, w.steps, w.seen)
                    if (steps.isEmpty()) emptyList() else net.send("POST", "/api/steps", obj("steps" to steps), part).undoSteps()
                }
                stepsDone(w, undo)
                out.undo = undo + out.undo
                out.reload = true
            }
            is Work.Place -> {
                val undo = insist { boot ->
                    val steps = current(boot, w.ids.map { moveStep(it, 1, w.target) }, w.seen)
                    val items = steps.map { obj("id" to it["id"], "version" to it["version"]) }
                    net.send("POST", "/api/bulk", obj("items" to items, "action" to obj("type" to "move", "target" to w.target)), part).undoSteps()
                }
                stepsDone(w, undo)
                out.undo = undo + out.undo
                out.reload = true
            }
            Work.Purge -> {
                val ids = out.undo.mapNotNull { if (it.str("op") == "untrash") it.str("trashId") else null }
                if (ids.isEmpty()) continue
                val undo = net.send("POST", "/api/trash/purge", obj("ids" to ids), part).undoSteps()
                out.undo = if (undo.isEmpty()) emptyList() else undo + out.undo
                out.reload = true
            }
            is Work.Restore -> {
                out.restored = net.send("POST", "/api/trash/${part(w.trashId)}/restore", key = part).jsonObject
                // What follows changes what has come back: only the server knows how that looks.
                if (i < works.lastIndex) net.get<Bootstrap>("/api/bootstrap").let { b -> know { b } }
                out.reload = true
            }
            is Work.Empty -> {
                val done = net.send("POST", "/api/trash/purge", obj("ids" to w.trashIds), part)
                out.undo = done.undoSteps() + out.undo
                // Texts lose the pictures that are gone.
                out.reload = out.reload || (done.jsonObject["images"]?.jsonPrimitive?.intOrNull ?: 0) > 0
            }
            // The steps for it are only known when its turn comes: it goes as `Steps`.
            is Work.Back -> error("sent as steps")
        }
    }
    return out
}

private const val LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
private val rng = SecureRandom()
private fun random(n: Int): String = String(CharArray(n) { LETTERS[rng.nextInt(64)] })

/** As `ID_PREFIX` in `src/shared/api.ts`. */
private val PREFIX = mapOf(
    "project" to "p", "mark" to "k", "group" to "g", "release" to "r", "stage" to "s", "heading" to "h",
    "milestone" to "m", "task" to "t", "pillar" to "v", "term" to "w", "catalog" to "y", "note" to "n", "canvas" to "i",
)

/** An id in the shape of the server's own (`newId`). */
internal fun ownId(kind: String): String = PREFIX.getValue(kind) + random(12)
internal fun newKey(): String = random(24)
