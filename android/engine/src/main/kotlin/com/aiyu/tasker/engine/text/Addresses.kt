package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.JsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/* Addresses that stand in a text as they are. The rules are those of `src/shared/links.ts`. */

private val ADDRESS = Regex("(?:https?://|www\\.)[^\\s<>\"'`\uFFFC]+", RegexOption.IGNORE_CASE)
private val INSIDE_WORD = Regex("[\\p{L}\\p{N}_/.@-]")
private val NO_HOST = Regex("^(?:https?://)?(?:www\\.)?(?:[/.]|$)", RegexOption.IGNORE_CASE)
private const val AFTER = ".,;:!?*_~|\\"
private val BRACKETS = mapOf(')' to '(', ']' to '[', '}' to '{')

/** As spans of links. A full stop after one, or a bracket around it, is not part of it. */
fun addressesIn(text: String): List<Span> = ADDRESS.findAll(text).mapNotNull { m ->
    val from = m.range.first
    if (from > 0 && INSIDE_WORD.matches(text[from - 1].toString())) return@mapNotNull null
    var url = m.value
    while (url.isNotEmpty()) {
        val last = url.last()
        val open = BRACKETS[last]
        if (if (open != null) url.count { it == last } > url.count { it == open } else last in AFTER) url = url.dropLast(1) else break
    }
    val href = if (url.startsWith("www.", ignoreCase = true)) "https://$url" else url
    if (NO_HOST.containsMatchIn(url) || href.toHttpUrlOrNull() == null) null
    else Span(from, from + url.length, "link", mapOf("href" to JsonPrimitive(href)))
}.toList()

/** Those of a line that are no link and no code yet. They are only drawn as links: the text stays as it was written. */
val Line.addresses: List<Span> get() =
    if (type == "code_block") emptyList() else addressesIn(text).filter { a -> spans.none { (it.type == "link" || it.type == "code") && it.from < a.to && a.from < it.to } }

/** The web addresses of the lines in it that are one link and nothing else: their cards are shown below. */
val Line.loneLinks: List<String> get() {
    if (type != "paragraph") return emptyList()
    val links = spans.filter { it.type == "link" } + addresses
    var from = 0
    return text.split('\n').mapNotNull { row ->
        val at = from until from + row.length
        from = at.last + 2
        val here = links.filter { it.from < at.last + 1 && it.to > at.first }
        val href = here.mapNotNull { (it.attrs["href"] as? JsonPrimitive)?.content }.distinct().singleOrNull()
        href?.takeIf { it.startsWith("http", ignoreCase = true) && at.all { i -> text[i].isWhitespace() || here.any { l -> i in l.from until l.to } } }
    }
}
