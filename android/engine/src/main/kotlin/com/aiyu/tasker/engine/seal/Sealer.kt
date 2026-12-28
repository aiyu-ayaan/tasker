package com.aiyu.tasker.engine.seal

import com.aiyu.tasker.engine.net.ApiException
import kotlinx.serialization.json.*
import java.util.concurrent.ConcurrentHashMap

/** What encryption says or puts into texts, as in `src/shared/i18n/en.json` ("sealing.…"). The app brings it from its strings. */
data class SealWords(
    val locked: String = "Encrypted",
    /** Goes into stored texts, so it has to be the same as on the web. */
    val removed: String = "[IMAGE WAS DELETED]",
    val copy: String = "%s (copy)",
    val drawing: String = "Drawing",
    val needsKey: String = "This project is encrypted. It can only be changed with its key.",
    val changed: String = "Somebody changed this just now. Please try again.",
)

/** Which fields hold text, as `FIELDS` in `src/shared/sealedFields.ts`. */
private val FIELDS = mapOf(
    "project" to listOf("name", "icon"),
    "mark" to listOf("emoji", "name"),
    "group" to listOf("title"),
    "release" to listOf("name", "title", "desc"),
    "stage" to listOf("name"),
    "heading" to listOf("title"),
    "milestone" to listOf("title", "desc"),
    "task" to listOf("title", "desc", "changelog"),
    "pillar" to listOf("name", "desc"),
    "term" to listOf("term", "desc"),
    "catalog" to listOf("name"),
    "note" to listOf("title", "desc", "icon"),
    "drawing" to listOf("name", "svg"),
    "folder" to listOf("name"),
    "canvas" to listOf("data"),
)

/** Numbers in catalogs are content as well. Sealed they are texts, marked so that they become numbers again. */
private const val NUMBER = "\u0000#"
internal fun asText(v: JsonPrimitive): String = if (v.isString) v.content else NUMBER + v.content
internal fun asValue(s: String): JsonPrimitive =
    if (!s.startsWith(NUMBER)) JsonPrimitive(s) else s.substring(NUMBER.length).let { n -> JsonPrimitive(n.toLongOrNull() ?: n.toDouble()) }

internal fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun JsonElement?.isText() = this is JsonPrimitive && this !is JsonNull && booleanOrNull == null

/**
 * Between the app and the server, port of `src/client/sealer.ts`: what comes is opened, what goes is sealed. The rest
 * of the app knows nothing of encryption. Without encrypted projects nothing is looked at. Safe on every thread.
 */
internal class Sealer(val words: SealWords = SealWords()) {
    private val keys = ConcurrentHashMap<String, SealKey>()
    private val sealed: MutableSet<String> = ConcurrentHashMap.newKeySet()
    /** No longer encrypted, but were. */
    private val reopened: MutableSet<String> = ConcurrentHashMap.newKeySet()
    /** What each thing belongs to, up to its project. Requests often name only the thing. */
    private val above = ConcurrentHashMap<String, String>()
    /** A project was encrypted or is no longer, or a key has come. */
    var onChange: () -> Unit = {}

    fun setKey(project: String, key: SealKey) {
        keys[project] = key
        onChange()
    }
    /** As they come from the server with the start data. One that is damaged stays closed, the others open. */
    fun takeKeys(all: JsonObject) {
        for ((project, given) in all) {
            val raw = runCatching { fromBase64Url(given.string()!!) }.getOrNull() ?: continue
            if (keys[project]?.raw?.contentEquals(raw) != true) runCatching { SealKey(raw) }.onSuccess { setKey(project, it) }
        }
    }
    /** The keys as they came, for the copy on the device. */
    val given: JsonObject get() = JsonObject(keys.mapValues { JsonPrimitive(toBase64Url(it.value.raw)) })
    fun keyOf(project: String): SealKey? = keys[project]
    fun need(project: String): SealKey = keys[project] ?: throw ApiException(words.needsKey, 423)

    val any: Boolean get() = sealed.isNotEmpty()
    val projects: Set<String> get() = sealed.toSet()
    val locked: Set<String> get() = sealed.filterTo(HashSet()) { !keys.containsKey(it) }
    fun isSealed(project: String?): Boolean = project != null && project in sealed

    /** Somebody else signs in, or another server is opened. */
    fun clear() {
        for (x in listOf(keys, above)) x.clear()
        sealed.clear()
        reopened.clear()
    }

    /** The project something is in, encrypted or not. */
    fun homeOf(id: String?): String? {
        var up = id?.let(above::get) ?: return null
        repeat(5) { up = above[up] ?: return up }
        return up
    }

    /** The encrypted project something is in, or `null`. */
    fun projectOf(id: String?): String? {
        var at = id
        repeat(5) {
            if (at == null || at in sealed) return at
            at = above[at!!]
        }
        return null
    }

    /* ---- What comes */

    /** Whether an answer needs a look at all. */
    fun concerns(raw: String): Boolean = any || "\"sealed\":true" in raw || hasSealed(raw)

    fun learn(x: JsonElement) {
        val before = projects
        var moved = false
        fun walk(o: JsonElement) {
            if (o is JsonArray) return o.forEach(::walk)
            if (o !is JsonObject) return
            val id = o["id"].string()
            if (id != null) {
                when ((o["sealed"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull) {
                    // Encrypted again after it was not, it has another key. Until then its files may need the old one.
                    true -> {
                        if (reopened.remove(id)) keys.remove(id)
                        sealed.add(id)
                    }
                    false -> if (sealed.remove(id)) reopened.add(id)
                    null -> {}
                }
                val up = listOf("projectId", "taskId", "milestoneId", "releaseId").firstNotNullOfOrNull { k -> o[k].string() }
                if (up != null) above.put(id, up)?.let { if (it != up) moved = true }
            }
            for ((k, v) in o) if (k != "undo") walk(v)
        }
        walk(x)
        if (moved || projects != before) onChange()
    }

    private fun plain(s: String) = openText(s, keys::get, words.locked, words.removed)

    /**
     * Opens everything in `x`. Not the steps to undo something: they go back as they came, and the server has signed
     * some of them. Nor `texts`: whoever asked for them opens them one by one.
     */
    fun open(x: JsonElement, name: String = ""): JsonElement = when (x) {
        is JsonPrimitive -> if (x.isString && hasSealed(x.content)) plain(x.content).let { if (sealedFor(x.content) != null) asValue(it) else JsonPrimitive(it) } else x
        is JsonArray -> {
            val all = x.map { open(it) }
            // The server sorts by the sealed text.
            fun by(key: String) = compareBy<JsonElement> { (it as? JsonObject)?.get(key).string().orEmpty().lowercase() }
            JsonArray(
                when {
                    name == "tags" && x.any { hasSealed(it.string().orEmpty()) } -> all.sortedBy { it.string().orEmpty() }
                    name == "terms" && any -> all.sortedWith(by("term"))
                    name == "catalogs" && any -> all.sortedWith(by("name"))
                    else -> all
                },
            )
        }
        is JsonObject -> {
            val only = (x["elements"] as? JsonArray)?.singleOrNull().string()
            val project = only?.let(::sealedFor)
            // A drawing: the whole scene is one sealed text.
            if (project != null) runCatching { Json.parseToJsonElement(openWhole(need(project), project, only, words.removed)) }.getOrDefault(JsonObject(mapOf("elements" to JsonArray(emptyList()))))
            else JsonObject(x.entries.associate { (k, v) -> (if (hasSealed(k)) plain(k) else k) to if (k == "undo" || k == "texts") v else open(v, k) })
        }
    }

    /* ---- What goes */

    /** Seals the texts of `fields`. What is sealed already stays as it is. */
    fun sealFields(project: String, kind: String, fields: JsonObject): JsonObject {
        fun seal(v: JsonElement, label: Boolean = false): JsonElement {
            if (!v.isText()) return v
            val s = asText(v as JsonPrimitive)
            if (s.isEmpty() || sealedFor(s) == project) return v
            return JsonPrimitive((if (label) ::sealName else ::sealText)(need(project), project, s))
        }
        fun JsonObject.each(of: Collection<String>) = JsonObject(mapValues { (k, v) -> if (k in of) seal(v) else v })
        val more = HashMap<String, JsonElement>()
        fun change(key: String, by: (JsonElement) -> JsonElement) { fields[key]?.takeIf { it !is JsonNull }?.let { more[key] = by(it) } }
        when (kind) {
            "task" -> change("tags") { tags -> JsonArray(tags.jsonArray.map { seal(it, true) }) }
            // Here the label is the key.
            "project" -> change("labelCovers") { c -> JsonObject(c.jsonObject.entries.associate { (k, v) -> seal(JsonPrimitive(k), true).jsonPrimitive.content to v }) }
            "catalog" -> {
                change("columns") { all -> JsonArray(all.jsonArray.map { it.jsonObject.each(setOf("name")) }) }
                change("rows") { all -> JsonArray(all.jsonArray.map { r -> JsonObject(r.jsonObject + ("cells" to r.jsonObject.getValue("cells").jsonObject.let { it.each(it.keys) })) }) }
            }
        }
        return JsonObject(fields.each(FIELDS.getValue(kind)) + more)
    }

    /** The body of a request as it may leave. */
    fun seal(path: String, o: JsonObject): JsonObject {
        if (!any) return o
        val (area, a, b) = path.removePrefix("/api/").split('/', '?').let { Triple(it[0], it.getOrNull(1), it.getOrNull(2)) }
        fun fields(id: String?, kind: String, what: JsonElement?): JsonElement? {
            val project = projectOf(id)
            return if (project != null && what is JsonObject && kind in FIELDS) sealFields(project, kind, what) else what
        }
        fun whole(id: String?, kind: String) = fields(id, kind, o) as JsonObject
        fun within(id: String?, kind: String, of: JsonObject = o) = fields(id, kind, of["changes"])?.let { JsonObject(of + ("changes" to it)) } ?: of
        return when (area) {
            "kind" -> if (b != null) within(b, a!!) else whole(o["projectId"].string() ?: o["releaseId"].string(), a!!)
            "drawings" -> if (a != null) within(a, "drawing") else whole(o["taskId"].string() ?: o["milestoneId"].string(), "drawing")
            "bildordner" -> whole(a?.takeIf { it != "einsortieren" } ?: o["projectId"].string(), "folder")
            "canvas" -> JsonObject(o + ("items" to JsonArray(o.getValue("items").jsonArray.map { fields(a, "canvas", it)!! })) +
                (o["text"]?.let { mapOf("text" to (fields(a, "note", JsonObject(mapOf("desc" to it))) as JsonObject).getValue("desc")) }.orEmpty()))
            "duplicate" -> whole(o["id"].string(), "task")
            "steps" -> JsonObject(o + ("steps" to JsonArray(o.getValue("steps").jsonArray.map { s ->
                s.jsonObject.let { if (it["op"].string() == "patch") within(it["id"].string(), it["kind"].string()!!, it) else it }
            })))
            "bulk" -> {
                val action = o.getValue("action").jsonObject
                val project = projectOf(o.getValue("items").jsonArray.firstOrNull()?.jsonObject?.get("id").string())
                if (project == null || action["type"].string() != "tag") o
                else JsonObject(o + ("action" to JsonObject(action + ("tag" to JsonPrimitive(sealName(need(project), project, action["tag"].string().orEmpty()))))))
            }
            else -> o
        }
    }
}
