package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Term
import com.aiyu.tasker.engine.text.Line

/** A place in a text, and the term as the glossary spells it. */
data class TermHit(val from: Int, val to: Int, val term: String)

/** Terms are found in any case, with up to three letters of ending, only as whole words. Longer ones first. */
fun termRegex(terms: List<String>): Regex? {
    val list = terms.map { it.trim() }.filter { it.isNotEmpty() }.distinct().sortedByDescending { it.length }
    if (list.isEmpty()) return null
    return Regex(
        """(?<![\p{L}\p{N}])(${list.joinToString("|") { Regex.escape(it) }})([a-zäöüß]{0,3})(?![\p{L}\p{N}])""",
        RegexOption.IGNORE_CASE,
    )
}

fun findTerm(list: List<Term>, word: String): Term? = list.find { it.term.trim().equals(word.trim(), ignoreCase = true) }

/** All places in a text. With `seen` only the first of each term, across several calls. */
fun termHits(text: String, terms: List<String>, seen: MutableSet<String>? = null): List<TermHit> =
    allHits(termRegex(terms), text, terms).filter { seen?.add(it.term.trim().lowercase()) != false }

private fun allHits(regex: Regex?, text: String, terms: List<String>): List<TermHit> = regex?.findAll(text).orEmpty().map { m ->
    val word = m.groupValues[1]
    TermHit(m.range.first, m.range.last + 1, terms.find { it.trim().equals(word, ignoreCase = true) } ?: word)
}.toList()

/** The hits of a page, as `decorate` on the web: each term once, none in code, links, references or pictures. */
class TermFinder(private val terms: List<String>) {
    private val regex = termRegex(terms)
    // Only the line one writes in is new at the next key.
    private val found = HashMap<String, List<TermHit>>()

    fun page(lines: List<Line>): Map<List<Int>, List<TermHit>> {
        if (regex == null) return emptyMap()
        if (found.size > 4000) found.clear()
        val seen = HashSet<String>()
        val out = HashMap<List<Int>, List<TermHit>>()
        for (line in lines) {
            if (line.type == "code_block") continue
            val text = line.text.toCharArray()
            for (s in line.spans) if (s.type in HIDING) text.fill('\uFFFC', s.from, s.to)
            val hits = found.getOrPut(String(text)) { allHits(regex, String(text), terms) }.filter { seen.add(it.term.trim().lowercase()) }
            if (hits.isNotEmpty()) out[line.path] = hits
        }
        return out
    }

    private companion object { val HIDING = setOf("code", "link", "ref", "image") }
}

/** How often a term occurs in the texts. */
fun termCount(term: String, texts: List<String>): Int = termRegex(listOf(term))?.let { re -> texts.sumOf { re.findAll(it).count() } } ?: 0
