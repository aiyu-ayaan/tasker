package com.aiyu.tasker.engine.text

/*
 * Blocks of a page that have no syntax of their own in Markdown; the rules are those of `src/shared/pageBlocks.ts`.
 * A toggle is a list entry that begins with an arrow, a callout a quote that begins with an emoji, the table of
 * contents a line with nothing but `[TOC]`, and a link to a page an ordinary link to `/s/<id>`.
 */
const val OPEN = "▾"
const val CLOSED = "▸"
const val CALLOUT = "💡"
const val TOC = "[TOC]"

fun toggleOpen(text: String): Boolean? = if (text.startsWith("$OPEN ")) true else if (text.startsWith("$CLOSED ")) false else null

fun isCallout(text: String): Boolean = text.isNotEmpty() && text.codePointAt(0).let {
    it in 0x1F000..0x1FAFF || it in 0x2600..0x27BF || it in 0x2B00..0x2BFF || it == 0x2139 || it == 0x203C
}

private val PAGE_LINK = Regex("^/s/([A-Za-z0-9_-]{1,64})$")
fun pageHref(id: String) = "/s/$id"
fun pageIdOf(href: String): String? = PAGE_LINK.find(href)?.groupValues?.get(1)

/** What a link to a page is stored with; a bracket would end it. */
fun linkText(title: String): String = title.replace(Regex("[\\[\\]\n]"), "").trim()

/** Is this line the title of a toggle, and is it open? */
val Line.toggle: Boolean? get() = if ((frames.lastOrNull() as? Frame.Bullet)?.first == true) toggleOpen(text) else null

/** Without what is folded away in closed toggles. */
fun shownLines(lines: List<Line>): List<Line> {
    val closed = lines.filter { it.toggle == false }.map { it.path }
    return if (closed.isEmpty()) lines else lines.filter { l -> closed.none { l.path != it && l.path.take(it.size - 1) == it.dropLast(1) } }
}
