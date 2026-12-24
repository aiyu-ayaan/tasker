package com.aiyu.tasker.engine.seal

import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.net.Http
import com.aiyu.tasker.engine.net.obj
import kotlinx.serialization.json.*

/**
 * Moving between projects with different keys, port of `src/client/crossing.ts`: the request brings all texts of what
 * moves, sealed for the project they go to.
 */

/** What a request moves out of its project, and where to. Only if one of the two projects is encrypted. */
internal fun Sealer.crossings(path: String, o: JsonObject): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    fun at(id: String?, target: JsonObject) {
        val from = homeOf(id)
        val to = homeOf(listOf("parentId", "milestoneId", "groupId").firstNotNullOfOrNull { target[it].string() }) ?: target["projectId"].string()
        if (id != null && from != null && to != null && from != to && (isSealed(from) || isSealed(to))) out[id] = to
    }
    val part = path.removePrefix("/api/").split('/', '?')
    val action = o["action"] as? JsonObject
    when {
        part[0] == "move" -> at(o["id"].string(), o)
        part[0] == "bulk" && action?.get("type").string() == "move" -> for (i in o.getValue("items").jsonArray) at(i.jsonObject["id"].string(), action!!.getValue("target").jsonObject)
        part[0] == "steps" -> for (s in o.getValue("steps").jsonArray.map { it.jsonObject }) when {
            s["op"].string() == "move" -> at(s["id"].string(), s.getValue("target").jsonObject)
            s["op"].string() == "patch" && s["kind"].string() == "milestone" -> at(s["id"].string(), s.getValue("changes").jsonObject)
        }
        part[0] == "kind" && part.getOrNull(1) == "milestone" && part.size == 3 -> (o["changes"] as? JsonObject)?.let { at(part[2], it) }
    }
    return out
}

/** The same text for another project, or readable. It is opened again and compared, because afterwards the old one is gone. */
private fun Sealer.reseal(value: JsonPrimitive, label: Boolean, to: String?): JsonPrimitive {
    if (value.content.isEmpty()) return value
    val from = value.string()?.let(::sealedFor)
    val plain = if (from != null) asValue(openWhole(need(from), from, value.content, words.removed)) else value
    if (to == null) return plain
    val key = need(to)
    val text = asText(plain)
    val sealed = (if (label) ::sealName else ::sealText)(key, to, text)
    if (openWhole(key, to, sealed, words.removed) != text) throw ApiException(words.changed, 409)
    return JsonPrimitive(sealed)
}

/** What the request has to bring along (`moving`). */
internal suspend fun Sealer.bringTexts(moves: Map<String, String>, http: Http, queued: Boolean): JsonObject {
    // Before anything else: from the next request on nobody can write in these texts for a while.
    for ((id, to) in moves) for (p in listOf(homeOf(id), to)) if (p != null && isSealed(p)) need(p)
    val got = http.send("POST", "/api/texts", obj("ids" to moves.keys, "to" to moves.values.distinct()), queued = queued).jsonObject
    val texts = got.getValue("texts").jsonArray.map { it.jsonObject }
    val up = texts.associate { it["id"].string() to it["up"].string() }
    fun goal(t: JsonObject): String {
        var id = t["id"].string()
        while (id != null) id = moves[id]?.let { return it } ?: up[id]
        throw ApiException(words.changed, 409)
    }
    val swapped = texts.map { t ->
        val to = goal(t).takeIf(::isSealed)
        JsonObject(t.filterKeys { it in setOf("kind", "id", "was") } + ("texts" to JsonArray(t.getValue("texts").jsonArray.map { x ->
            reseal(x.jsonObject.getValue("value").jsonPrimitive, x.jsonObject["label"]?.jsonPrimitive?.booleanOrNull == true, to)
        })))
    }
    // The server finds the same mark by its name, which it cannot read here.
    val marks = got.getValue("marks").jsonArray.map { it.jsonObject }
    val same = HashMap<String, JsonElement>()
    for (t in texts) {
        val mark = t["mark"].string()?.let { id -> marks.find { it["id"].string() == id } } ?: continue
        val id = mark["id"].string()!!
        if (id in same) continue
        val to = goal(t)
        val name = mark["name"].string().orEmpty()
        val there = marks.find { it["projectId"].string() == to && it["name"].string().equals(name, ignoreCase = true) }
            ?: http.send("POST", "/api/kind/mark", obj("projectId" to to, "emoji" to mark["emoji"], "name" to name), queued = queued).jsonObject
        same[id] = there.getValue("id")
    }
    return obj("hold" to got["hold"], "texts" to swapped, "marks" to JsonObject(same))
}
