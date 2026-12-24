package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.logic.mergeText
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

/**
 * Two versions that do not fit together: the person decides. Plain data, so that an open question can be stored.
 * In an encrypted project it holds the opened text; an answer goes through the queue, which seals it.
 */
@Serializable
@ConsistentCopyVisibility
data class Clash internal constructor(
    val key: String,
    val kind: String,
    val id: String,
    val title: String,
    /** The fields both changed, as they are here and there. */
    val mine: JsonObject,
    val theirs: JsonObject,
    /** Deleted there; [mine] is what was changed here. */
    val gone: Boolean = false,
    /** The entry in the trash that brings it back. `null`: it is not there, so it cannot come back. */
    val trashId: String? = null,
    /** Only of a text both wrote in at the same place: with both where they meet. [mine] is what is stored already. */
    val both: String? = null,
    /** What keeping mine still has to do. */
    internal val works: List<Work> = emptyList(),
) {
    /** The one text it is about; it can be written anew. */
    val text: String? get() = mine.keys.singleOrNull()?.takeIf { !gone && it in TEXTS && works.all { w -> w is Work.Edit } }

    fun mineOf(field: String): String = (mine[field] as? JsonPrimitive)?.contentOrNull.orEmpty()
    fun theirsOf(field: String): String = (theirs[field] as? JsonPrimitive)?.contentOrNull.orEmpty()
}

private val TEXTS = setOf("title", "name", "term", "desc", "changelog")

sealed interface Answer {
    data object Mine : Answer
    data object Theirs : Answer
    data object Both : Answer
    data class New(val text: String) : Answer
}

private fun text(o: JsonObject, key: String) = (o[key] as? JsonPrimitive)?.contentOrNull

/** Where they do not meet, both versions already hold what the other one changed. */
internal fun textClash(kind: String, id: String, title: String, before: String, ours: String, theirs: String) = Clash(
    newKey(), kind, id, title, obj("desc" to mergeText(before, ours, theirs).text), obj("desc" to mergeText(before, theirs, ours).text),
    both = mergeText(before, ours, theirs, true).text,
)

/* ---------------------------------------------------------------- Asking */

private val REFS = listOf("projectId" to "project", "releaseId" to "release", "milestoneId" to "milestone", "groupId" to "group", "markId" to "mark", "sectionId" to "task")

/** What it needs and is no longer there. */
private fun missing(b: Bootstrap, w: Work, made: Set<String>): Pair<String, String>? {
    fun gone(kind: String, id: String?) = (kind to id.orEmpty()).takeIf { id != null && id !in made && KINDS.getValue(kind).find(b, id) == null }
    fun named(kind: String, fields: JsonObject): Pair<String, String>? =
        REFS.firstNotNullOfOrNull { (key, of) -> gone(of, text(fields, key)) } ?: if (kind in setOf("task", "note", "project")) gone(kind, text(fields, "parentId")) else null
    return when (w) {
        is Work.Create -> if (KINDS.getValue(w.kind).find(b, w.id) != null) null else named(w.kind, w.input)
        is Work.Edit -> gone(w.kind, w.id) ?: named(w.kind, w.changes)
        is Work.Place -> w.ids.firstNotNullOfOrNull { gone("task", it) } ?: named("task", w.target)
        is Work.Steps -> w.steps.firstNotNullOfOrNull { s ->
            val kind = text(s, "kind") ?: "task"
            when (text(s, "op")) {
                "patch" -> gone(kind, text(s, "id")) ?: named(kind, s.getValue("changes").jsonObject)
                "move" -> gone("task", text(s, "id")) ?: named("task", s.getValue("target").jsonObject)
                else -> null
            }
        }
        Work.Purge, is Work.Restore, is Work.Empty, is Work.Back -> null
    }
}

/** For each thing alone, so that one clash does not hold up the others. */
private fun apart(w: Work): List<Work> = when {
    w is Work.Place && w.ids.size > 1 -> w.ids.mapIndexed { i, id -> Work.Place(listOf(id), w.target, listOf(w.seen.getOrNull(i))) }
    w is Work.Steps && w.steps.size > 1 -> w.steps.indices.groupBy { text(w.steps[it], "id") }.values.map { at -> Work.Steps(at.map(w.steps::get), at.map(w.seen::getOrNull)) }
    else -> listOf(w)
}

/** What it wants of one thing: kind, id, what it said, what it shall say. */
private class Wish(val kind: String, val id: String, val was: JsonObject, val wanted: JsonObject)

private fun wishes(w: Work): List<Wish> = when (w) {
    is Work.Edit -> listOf(Wish(w.kind, w.id, pick(w.was, w.changes.keys.filter { it != "desc" && it !in LISTS && it !in ORDERS }), w.changes))
    is Work.Place -> w.ids.mapIndexedNotNull { i, id -> w.seen.getOrNull(i)?.let { Wish("task", id, it, w.target) } }
    is Work.Steps -> w.steps.mapIndexedNotNull { i, s ->
        val move = text(s, "op") == "move"
        w.seen.getOrNull(i)?.let { Wish(if (move) "task" else text(s, "kind")!!, text(s, "id")!!, it, s.getValue(if (move) "target" else "changes").jsonObject) }
    }
    else -> emptyList()
}

private fun nameOf(b: Bootstrap, kind: String, id: String): String? =
    KINDS.getValue(kind).find(b, id)?.let { nameOf(KINDS.getValue(kind).fields(it)) }

/** [rest]: what fits after all and can be sent again. */
internal class Sorted(val clashes: List<Clash>, val rest: List<Work>)

/** What of refused works needs an answer. [b] and [trash] are what the server has now. */
internal fun sortOut(b: Bootstrap, all: List<Work>, title: String, trash: List<TrashEntry>): Sorted {
    // Bringing back is part of an answer; what is still missing is asked about again.
    val works = all.filter { it !is Work.Restore }
    val made = works.filterIsInstance<Work.Create>().mapTo(HashSet()) { it.id }
    fun gone(at: Pair<String, String>, works: List<Work>): Clash {
        val (kind, id) = at
        // An older server does not say what an entry holds.
        val entry = trash.find { id in it.holds } ?: trash.find { it.holds.isEmpty() && it.kind == kind && it.title == title }
        val mine = works.flatMap { w -> if (w is Work.Create) listOf(w.input) else wishes(w).map { it.wanted } + listOfNotNull((w as? Work.Edit)?.changes) }
        return Clash(newKey(), kind, id, title.ifEmpty { entry?.title.orEmpty() }, mine.fold(JsonObject(emptyMap())) { x, y -> JsonObject(x + y) }, JsonObject(emptyMap()), true, entry?.id, works = works)
    }
    // What hangs together with something new stays together.
    if (made.isNotEmpty()) works.firstNotNullOfOrNull { missing(b, it, made) }?.let { return Sorted(listOf(gone(it, works)), emptyList()) }
    val clashes = ArrayList<Clash>()
    val rest = ArrayList<Work>()
    for (whole in works) {
        val parts = apart(whole)
        val fits = ArrayList<Work>()
        val before = clashes.size
        for (w in parts) {
            missing(b, w, made)?.let { clashes += gone(it, listOf(w)); continue }
            var theirs = JsonObject(emptyMap())
            var mine = theirs
            val wished = wishes(w)
            for (x in wished) {
                val now = KINDS.getValue(x.kind).run { fields(find(b, x.id) ?: return@run null) } ?: continue
                val keys = x.was.keys.filter { !same(now[it], x.was[it]) && !same(now[it], x.wanted[it]) }
                theirs = JsonObject(pick(now, keys) + theirs)
                mine = JsonObject(mine + pick(x.wanted, keys))
            }
            if (mine.isEmpty()) { fits += w; continue }
            val x = wished.first()
            val name = nameOf(b, x.kind, x.id) ?: title
            if (w is Work.Edit) {
                // Each field is a question of its own.
                for (k in mine.keys) clashes += Clash(newKey(), x.kind, x.id, name, pick(mine, listOf(k)), pick(theirs, listOf(k)), works = listOf(w.copy(changes = pick(w.changes, listOf(k)), was = pick(w.was, listOf(k)))))
                val other = w.changes.keys - mine.keys
                if (other.isNotEmpty()) rest += w.copy(changes = pick(w.changes, other), was = pick(w.was, other))
            } else clashes += Clash(newKey(), x.kind, x.id, name, mine, theirs, works = listOf(w))
        }
        if (clashes.size == before) rest += whole else rest += fits
    }
    return Sorted(clashes, rest)
}

/** What is changed again while its question is open belongs to the same one. */
internal fun List<Clash>.with(c: Clash): List<Clash> {
    // Of a text every version is kept: the one before is nowhere else.
    val i = if (c.both != null) -1 else indexOfFirst { o ->
        o.both == null && (o.kind == c.kind && o.id == c.id && o.gone == c.gone && (c.gone || o.mine.keys == c.mine.keys) || c.gone && o.works.any { it is Work.Create && it.id == c.id })
    }
    if (i < 0) return this + c
    val o = this[i]
    return toMutableList().also { it[i] = o.copy(mine = JsonObject(o.mine + c.mine), theirs = c.theirs, works = o.works + c.works) }
}

/* ---------------------------------------------------------------- Answering */

/** The works as if they were done now, one on top of the other. */
private fun again(b: Bootstrap, works: List<Work>): List<Work> {
    var x = b
    return works.map { w ->
        when (w) {
            is Work.Edit -> editOf(x, w.kind, w.id, w.changes)
            is Work.Steps -> stepsOf(x, w.steps)
            is Work.Place -> placeOf(x, w.ids, w.target)
            else -> w
        }.also { x = draw(x, it) }
    }
}

/** What an answer still has to change. Nothing if it is so already. */
internal fun answered(b: Bootstrap, c: Clash, a: Answer): List<Work> {
    val field = c.text
    if (a is Answer.Both || a is Answer.New || c.both != null) {
        if (field == null) return emptyList()
        // What the server has, as far as the question knows. If it has changed once more, that is asked too.
        val now = if (c.both != null) c.mine else c.theirs
        val text = when (a) {
            Answer.Mine -> c.mineOf(field)
            Answer.Theirs -> c.theirsOf(field)
            Answer.Both -> c.both ?: return emptyList()
            is Answer.New -> a.text
        }
        return if (same(JsonPrimitive(text), now[field])) emptyList() else listOf(Work.Edit(c.kind, c.id, obj(field to text), now))
    }
    if (a == Answer.Theirs) return emptyList()
    if (c.gone) return listOfNotNull(c.trashId?.let(Work::Restore)) + c.works
    val kind = KINDS.getValue(c.kind)
    return again(kind.find(b, c.id)?.let { kind.put(b, kind.changed(it, c.theirs)) } ?: b, c.works)
}
