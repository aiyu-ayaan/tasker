package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import java.text.Collator
import java.util.Locale

/** Words must all occur, in small letters. `ref`: the digits of a number; with `$` before it only the number counts. */
data class SearchQuery(val words: List<String>, val tags: List<String>, val ref: String?, val refOnly: Boolean) {
    val isEmpty: Boolean get() = words.isEmpty() && tags.isEmpty() && ref == null
}

/** `snippet`: the text around the place, if a word is only in the description. */
data class SearchHit(val item: Item, val doc: Boolean, val snippet: String? = null)
data class NoteHit(val note: Note, val snippet: String?)

private val NUMBER = Regex("""^(\$?)([0-9]+)$""")
private val SPACES = Regex("""\s+""")

fun parseQuery(raw: String): SearchQuery {
    val text = raw.trim().lowercase()
    NUMBER.find(text)?.let { m ->
        val only = m.groupValues[1].isNotEmpty()
        return SearchQuery(if (only) emptyList() else listOf(text), emptyList(), m.groupValues[2], only)
    }
    val (tags, words) = text.split(SPACES).filter { it.isNotEmpty() }.partition { it.length > 1 && it.startsWith('#') }
    return SearchQuery(words, tags.map { it.drop(1) }, null, false)
}

private const val SNIPPET_BEFORE = 30
private const val SNIPPET_LENGTH = 110

private fun snippetOf(desc: String, words: List<String>): String? {
    val flat = desc.replace(SPACES, " ").trim()
    val at = words.map { flat.indexOf(it, ignoreCase = true) }.filter { it >= 0 }.minOrNull() ?: return null
    val start = maxOf(0, at - SNIPPET_BEFORE)
    val end = minOf(flat.length, start + SNIPPET_LENGTH)
    return (if (start > 0) "… " else "") + flat.substring(start, end) + if (end < flat.length) " …" else ""
}

/** Only what is not archived is found. */
fun isLive(ws: Workspace, x: Item): Boolean = when (x) {
    is Task -> ws.isActive(x)
    is Milestone -> !x.isArchived()
}

fun hitOf(ws: Workspace, x: Item): SearchHit = SearchHit(x, x is Task && ws.isDoc(x))

/**
 * Titles and descriptions of tasks, sections and milestones. The own project comes first, then the others in order;
 * inside of each what is done comes last, and before that number, start of title, title, description.
 * Without `all` the search stays in `projectId`.
 */
fun searchWorkspace(ws: Workspace, q: SearchQuery, projectId: String?, all: Boolean, within: List<String> = listOfNotNull(projectId)): List<SearchHit> {
    if (q.isEmpty) return emptyList()
    fun score(x: Item): Int? {
        if (!all && projectId != null && x.projectId !in within) return null
        if (q.tags.isNotEmpty()) {
            val tags = if (x is Task) effectiveTags(ws, x).tags.map { it.lowercase() } else return null
            if (!q.tags.all { want -> tags.any { it.startsWith(want) } }) return null
        }
        val title = x.title.lowercase()
        val number = x.ref.toString()
        return when {
            q.ref == number -> 0
            q.ref != null && number.startsWith(q.ref) -> 1
            q.refOnly -> null
            q.words.all { it in title } -> if (q.words.isNotEmpty() && title.startsWith(q.words[0])) 2 else 3
            q.words.all { it in title || x.desc.contains(it, ignoreCase = true) } -> 4
            else -> null
        }
    }

    val rank = ws.projects.sortedBy { it.order }.withIndex().associate { it.value.id to it.index + 1 }
    val collator = Collator.getInstance(Locale.UK).apply { strength = Collator.PRIMARY }
    return (ws.milestones.filter { isLive(ws, it) } + ws.tasks.filter { isLive(ws, it) })
        .mapNotNull { x -> score(x)?.let { x to it } }
        .sortedWith(
            compareBy<Pair<Item, Int>>({ if (it.first.projectId == projectId) 0 else rank[it.first.projectId] ?: 999 }, { it.first.isDone() }, { it.second })
                .thenBy(collator) { it.first.title }
                .thenBy { it.first.ref },
        )
        .map { (x, s) -> hitOf(ws, x).copy(snippet = if (s == 4) snippetOf(x.desc, q.words) else null) }
}

/** Pages have neither labels nor numbers, so only words find them: the title first, then the text. */
fun searchNotes(notes: List<Note>, q: SearchQuery, projectId: String?, all: Boolean, within: List<String> = listOfNotNull(projectId)): List<NoteHit> {
    if (q.words.isEmpty() || q.tags.isNotEmpty()) return emptyList()
    fun has(text: String) = q.words.all { text.contains(it, ignoreCase = true) }
    val (inTitle, rest) = notes.filter { all || projectId == null || it.projectId in within }.partition { has(it.title) }
    return inTitle.map { NoteHit(it, null) } + rest.filter { has("${it.title} ${it.desc}") }.map { NoteHit(it, snippetOf(it.desc, q.words)) }
}

/** Where the words stand in a text, to highlight them. */
fun splitMatches(text: String, words: List<String>): List<IntRange> {
    val found = words.filter { it.isNotEmpty() }
    if (found.isEmpty()) return emptyList()
    return Regex(found.joinToString("|") { Regex.escape(it) }, RegexOption.IGNORE_CASE).findAll(text).map { it.range }.toList()
}
