package com.aiyu.tasker.engine.logic

/** A cell as Markdown: `|` is escaped, line breaks become spaces. */
fun tableCell(text: String): String = text.replace(Regex("""\s*\n\s*"""), " ").replace("|", "\\|").trim()

/** Rows (the first is the head) as a Markdown table. `align`: left, center, right or null for each column. */
fun tableMarkdown(rows: List<List<String>>, align: List<String?> = emptyList()): String {
    val width = maxOf(1, align.size, rows.maxOfOrNull { it.size } ?: 0)
    fun line(cells: List<String>) = (0 until width).joinToString(" | ", "| ", " |") { tableCell(cells.getOrElse(it) { "" }) }
    val rule = (0 until width).joinToString(" | ", "| ", " |") {
        when (align.getOrNull(it)) {
            "left" -> ":---"
            "center" -> ":---:"
            "right" -> "---:"
            else -> "---"
        }
    }
    return (listOf(line(rows.firstOrNull().orEmpty()), rule) + rows.drop(1).map(::line)).joinToString("\n")
}
