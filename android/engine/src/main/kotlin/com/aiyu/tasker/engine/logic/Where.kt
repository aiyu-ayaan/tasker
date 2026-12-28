package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.live.Person
import com.aiyu.tasker.engine.store.View
import kotlinx.serialization.json.*

/**
 * The view and the item somebody has open; travels as their cursor in the room of a project. The other end is
 * `src/client/where.ts`.
 */
data class Where(val view: View, val item: String? = null, val writing: Boolean = false)

data class Present(val person: Person, val where: Where?)

private val NAMES = mapOf(
    View.Notes to "notes", View.SkillTree to "skilltree", View.Plan to "plan", View.Timeline to "timeline",
    View.Design to "design", View.Drawings to "drawings", View.Images to "bilder", View.Archive to "archive", View.Trash to "trash",
)
/** The name it has in the web client too. */
val View.id: String get() = NAMES.getValue(this)
private val ID = Regex("[\\w-]{1,64}")

fun encodeWhere(w: Where): String = buildJsonObject {
    put("v", NAMES.getValue(w.view))
    w.item?.let { put("i", it) }
    if (w.writing) put("w", 1)
}.toString()

/** Comes from other people's devices, so nothing in it is taken as given. */
fun decodeWhere(cursor: String?): Where? {
    val o = runCatching { Json.parseToJsonElement(cursor ?: return null) }.getOrNull() as? JsonObject ?: return null
    fun text(key: String) = (o[key] as? JsonPrimitive)?.contentOrNull
    val view = NAMES.entries.find { it.value == text("v") }?.key ?: return null
    return Where(view, text("i")?.takeIf(ID::matches), text("w") == "1")
}

/** Somebody can be in several rooms; the one that knows the item counts. */
fun presentIn(rooms: List<List<Person>>): List<Present> {
    val out = LinkedHashMap<Int, Present>()
    for (p in rooms.flatten()) if (out[p.id]?.where?.item == null) out[p.id] = Present(p, decodeWhere(p.at))
    return out.values.toList()
}
