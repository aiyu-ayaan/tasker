package com.aiyu.tasker.engine.logic

/**
 * Open questions in a text: `- ? question`. Answered by an indented line with `→` (or `->`) right below it.
 * As with checklists, lines in code blocks do not count.
 */
val QUESTION_RE = Regex("""^(\s*(?:[-*+]|[0-9]+[.)])\s+)\?(?=\s|$)""")
private val ANSWER_RE = Regex("""^(\s*)(?:→|->)\s?(.*)$""")
internal val FENCE = Regex("""^\s*(```|~~~)""")

internal fun fenceOf(line: String): String? = FENCE.find(line)?.groupValues?.get(1)

/** Tabs count like four spaces. */
internal fun indentOf(line: String): Int {
    var n = 0
    for (c in line) if (c == ' ') n++ else if (c == '\t') n += 4 else break
    return n
}

/** Calls `line` for each line outside of code blocks. */
internal inline fun outsideCode(lines: List<String>, line: (Int, String) -> Unit) {
    var fence: String? = null
    lines.forEachIndexed { i, l ->
        val f = fenceOf(l)
        if (f != null) fence = if (fence == f) null else fence ?: f
        else if (fence == null) line(i, l)
    }
}

/** The line behind everything that is indented deeper than the line at `from`, across blank lines and code blocks. */
internal fun endOfItem(lines: List<String>, from: Int): Int {
    val width = indentOf(lines[from])
    var to = from + 1
    var inner: String? = null
    for (j in from + 1 until lines.size) {
        val l = lines[j]
        val g = fenceOf(l)
        if (inner != null) {
            if (g == inner) inner = null
            to = j + 1
            continue
        }
        if (l.isBlank()) continue
        if (indentOf(l) <= width) break
        inner = g
        to = j + 1
    }
    return to
}

/** `n` counts the questions of the text, `from` and `to` are lines (`to` exclusive). */
data class Question(val n: Int, val from: Int, val to: Int, val text: String, val answerLine: Int?, val answer: String?)

fun questions(s: String?): List<Question> {
    if (s == null || '?' !in s) return emptyList()
    val lines = s.split('\n')
    val out = mutableListOf<Question>()
    outsideCode(lines) { i, line ->
        val m = QUESTION_RE.find(line) ?: return@outsideCode
        val to = endOfItem(lines, i)
        val next = lines.getOrNull(i + 1)?.takeIf { i + 1 < to && indentOf(it) > indentOf(line) }
        val a = next?.let(ANSWER_RE::find)
        out += Question(out.size, i, to, line.substring(m.value.length).trim(), a?.let { i + 1 }, a?.groupValues?.get(2)?.trim())
    }
    return out
}

fun openQuestions(s: String?): List<Question> = questions(s).filter { it.answerLine == null }
fun hasOpenQuestion(s: String?): Boolean = openQuestions(s).isNotEmpty()

/** Removes the n-th question and all that belongs to it. */
fun removeQuestion(s: String, n: Int): String {
    val q = questions(s).getOrNull(n) ?: return s
    val lines = s.split('\n')
    return (lines.take(q.from) + lines.drop(q.to)).joinToString("\n")
}

/** Sets the answer of the n-th question; an empty one takes it away. */
fun answerQuestion(s: String, n: Int, answer: String): String {
    val q = questions(s).getOrNull(n) ?: return s
    val lines = s.split('\n').toMutableList()
    val lead = QUESTION_RE.find(lines[q.from])!!.groupValues[1].replace("\t", "    ")
    val text = answer.trim().replace(Regex("""\s*\n\s*"""), " ")
    val line = " ".repeat(lead.length) + "→ " + text
    if (q.answerLine != null) {
        if (text.isNotEmpty()) lines[q.answerLine] = line else lines.removeAt(q.answerLine)
    } else if (text.isNotEmpty()) lines.add(q.from + 1, line)
    return lines.joinToString("\n")
}

fun prependQuestion(s: String?, text: String): String = "- ? $text" + below(s)

internal fun below(s: String?): String = if (s.isNullOrBlank()) "" else "\n\n" + s.trimStart('\n')
