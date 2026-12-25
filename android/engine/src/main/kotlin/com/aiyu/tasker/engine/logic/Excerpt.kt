package com.aiyu.tasker.engine.logic

private val Marks = Regex("""!\[[^]]*]\([^)]*\)|!\[\[[^]]*]]|\[!\w+]""")
/** Lines that are all sign: the rule under a table's head (or across the page), and the fences of code. */
// Dashes only repeat with something between them: else a long line of them with a title behind it takes Android's Regex minutes.
private val Frames = Regex("""(?m)^[ \t]*(?:\|?[ \t]*:?-{3,}:?(?:(?:[ \t]*\|[ \t]*|[ \t]+):?-{3,}:?)*[ \t]*\|?|(?:```|~~~).*)[ \t]*(?:\n|$)""")
private val Cells = Regex("""[ \t]*\|[ \t]*""")
private val Links = Regex("""\[([^]]*)]\([^)]*\)""")
private val Leads = Regex("""(?m)^\s*(?:[-*+>]\s+|\d+\.\s+|#+\s+)?(?:\[[ xX]]\s+)?""")
private val Signs = Regex("""`+|[▾▸▥⟳] ?|(?<=`)\$|\$(?=`)|\\(?=[!-/:-@\[-`{-~])""")
/** Emphasis only around words: snake_case and 2*3 keep their signs. */
private val Emphasis = Regex("""(^|[^\p{L}\p{N}\\])(\*{1,3}|_{1,3}|~~)(?=\S)(.*?[^\s\\])\2(?![\p{L}\p{N}])""", RegexOption.MULTILINE)
/** TeX, inline or a block, and code in a line: their signs are not Markdown. */
private val Literal = Regex("""(?m)\$\`([^`\n]*)`\$|(?<!`)`([^`\n]+)`(?!`)|^[ \t]*```math[ \t]*\n([\s\S]*?)(?:\n[ \t]*```[ \t]*$|\z)""")

/** The beginning of a page without its Markdown, numbers of tasks turned into their titles. */
fun excerpt(md: String, ws: Workspace): String {
    val kept = mutableListOf<String>()
    val held = Literal.replace(md.take(600)) { m -> kept += m.groupValues.drop(1).joinToString(""); "\u0000${kept.lastIndex}\u0000" }
    val plain = held.replace(Frames, "").replace(Marks, "").replace(Links, "$1").replace(Cells, "  ").replace(Leads, "")
        // Twice, for emphasis inside emphasis.
        .replace(Emphasis, "$1$3").replace(Emphasis, "$1$3").replace(Signs, "").trim()
    val named = REF_PATTERN.replace(plain) { m -> m.groupValues[1] + (ws.tasks.find { it.ref == m.groupValues[2].toInt() }?.title?.ifBlank { null } ?: "$${m.groupValues[2]}") }
    return kept.foldIndexed(named) { i, text, tex -> text.replace("\u0000$i\u0000", tex) }
}
