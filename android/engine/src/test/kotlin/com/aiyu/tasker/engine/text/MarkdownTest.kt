package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Test

class MarkdownTest {
    private val cases = Json.parseToJsonElement(javaClass.getResource("/markdown-cases.json")!!.readText()).jsonArray.map { it.jsonObject }

    /** Without what is null or a default: the two sides leave out different things. */
    private fun plain(e: JsonElement): JsonElement = when (e) {
        is JsonObject -> JsonObject(e.filter { (k, v) ->
            v !is JsonNull && !(k == "attrs" && plain(v) == JsonObject(emptyMap())) && !((k == "colspan" || k == "rowspan") && v == JsonPrimitive(1))
        }.mapValues { plain(it.value) })
        is JsonArray -> JsonArray(e.map(::plain))
        else -> e
    }

    @Test fun `reads like the web app`() = compare { plain(it["doc"]!!) to plain(Json.encodeToJsonElement(DocNode.serializer(), parseMarkdown(it.text))) }

    @Test fun `writes like the web app`() = compare {
        it["back"]!! to JsonPrimitive(serializeMarkdown(Json.decodeFromJsonElement(DocNode.serializer(), it["doc"]!!)))
    }

    private val JsonObject.text get() = getValue("text").jsonPrimitive.content

    private fun compare(of: (JsonObject) -> Pair<JsonElement, JsonElement>) {
        val wrong = cases.mapNotNull { c -> of(c).takeIf { it.first != it.second }?.let { "${c.text}\n  web: ${it.first}\n  app: ${it.second}" } }
        assertEquals("${wrong.size} of ${cases.size} differ:\n${wrong.sortedBy { it.length }.take(8).joinToString("\n\n")}\n", 0, wrong.size)
    }
}
