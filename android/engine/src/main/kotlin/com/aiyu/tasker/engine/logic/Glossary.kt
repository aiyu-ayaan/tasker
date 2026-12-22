package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Term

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
    termRegex(terms)?.findAll(text).orEmpty().mapNotNull { m ->
        val word = m.groupValues[1]
        val term = terms.find { it.trim().equals(word, ignoreCase = true) } ?: word
        if (seen?.add(term.trim().lowercase()) == false) null else TermHit(m.range.first, m.range.last + 1, term)
    }.toList()

/** How often a term occurs in the texts. */
fun termCount(term: String, texts: List<String>): Int = termRegex(listOf(term))?.let { re -> texts.sumOf { re.findAll(it).count() } } ?: 0
