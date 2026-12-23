package com.aiyu.tasker.engine.text

/*
 * Blocks of a page that have no syntax of their own in Markdown; the rules are those of `src/shared/pageBlocks.ts`.
 * A toggle is a list entry that begins with an arrow, a callout a quote that begins with an emoji, the table of
 * contents a line with nothing but `[TOC]`, and a link to a page an ordinary link to `/s/<id>`.
 * Columns are a list whose entries all begin with `▥`, a synced block a line with nothing but `[⟳ Title](/s/<id>)`.
 * Colours, buttons and people are links with an address of their own; such an address never leaves the app.
 */
const val OPEN = "▾"
const val CLOSED = "▸"
const val CALLOUT = "💡"
const val TOC = "[TOC]"
const val COLUMN = "▥"
const val SYNCED = "⟳"
const val MATH = "math"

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

/* ------------------------------------------------------------ Addresses of our own */

val COLOURS = listOf("gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red")

/** `back`: the colour lies behind the text. */
data class Colour(val name: String, val back: Boolean)
fun colourHref(c: Colour) = "color:${c.name}${if (c.back) "-bg" else ""}"
fun colourOf(href: String): Colour? = href.removePrefix("color:").takeIf { it != href }?.let { Colour(it.removeSuffix("-bg"), it.endsWith("-bg")) }?.takeIf { it.name in COLOURS }

/** `action`: task, page or todo. */
data class ButtonAction(val action: String, val title: String)
val BUTTON_ACTIONS = listOf("task", "page", "todo")
private val BUTTON = Regex("^button:(task|page|todo)\\?title=([^&#]*)$")
fun buttonHref(action: String, title: String) = "button:$action?title=${encoded(title)}"
fun buttonOf(href: String): ButtonAction? = BUTTON.find(href)?.let { m -> decoded(m.groupValues[2])?.let { ButtonAction(m.groupValues[1], it) } }

/** As `encodeURIComponent` does it, and what it leaves out except `~`: a parenthesis would end the link. */
private fun encoded(s: String) = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20").replace("*", "%2A").replace("%7E", "~")
private fun decoded(s: String): String? = runCatching { java.net.URLDecoder.decode(s.replace("+", "%2B"), "UTF-8") }.getOrNull()

private val PERSON = Regex("^person:([A-Za-z0-9_-]{1,64})$")
fun personHref(id: String) = "person:$id"
fun personIdOf(href: String): String? = PERSON.find(href)?.groupValues?.get(1)

/** Addresses only this app understands. */
fun isOwnAddress(href: String): Boolean = Regex("^(color|button|person):", RegexOption.IGNORE_CASE).containsMatchIn(href)

enum class FileKind { Video, Audio, Other }
/** An uploaded file; the kind follows from the ending the server gave it. */
data class FileLink(val id: String, val ext: String) {
    val kind: FileKind get() = when (ext) { "mp4", "webm", "mov" -> FileKind.Video; "mp3", "m4a", "ogg", "wav" -> FileKind.Audio; else -> FileKind.Other }
}
private val FILE = Regex("^/api/files/([A-Za-z0-9_-]{1,64})\\.([a-z0-9]{1,8})$")
fun fileOf(href: String): FileLink? = FILE.find(href)?.let { FileLink(it.groupValues[1], it.groupValues[2]) }

/* ------------------------------------------------------------ What a line is */

/** A column that is still empty loses its space on the way through Markdown. */
private fun isColumn(text: String) = text == COLUMN || text.startsWith("$COLUMN ")
internal fun isColumns(list: DocNode) = list.type == "bullet_list" && list.content.all { i -> isColumn(i.content[0].content.joinToString("") { it.lineText }) }

/** How many letters at the start only say what the line is, and are not shown. */
val Line.sign: Int get() = if (toggle != null) 2 else if ((frames.lastOrNull() as? Frame.Bullet)?.let { it.first && it.column != null } == true) minOf(2, text.length) else 0

/** The buttons, if there is nothing else in the line. */
val Line.buttons: List<Span> get() = spans.filter { it.type == "link" && buttonOf(it.string("href")) != null }
    .takeIf { b -> type == "paragraph" && b.isNotEmpty() && text.filterIndexed { i, _ -> b.none { i in it.from until it.to } }.isBlank() }.orEmpty()

internal fun Span.string(key: String): String = attrs.string(key).orEmpty()

/** The link a paragraph consists of, if there is nothing else in it. */
private val Line.lone: Span? get() = if (type != "paragraph") null else spans.find { it.type == "link" && it.from == 0 && text.substring(it.to).isBlank() }
/** The page whose text stands here. */
val Line.synced: String? get() = lone?.takeIf { text.startsWith("$SYNCED ") }?.let { pageIdOf(it.string("href")) }
val Line.file: FileLink? get() = lone?.let { fileOf(it.string("href")) }
/** Shown as something else than letters, and removed as one piece. */
val Line.solid: Boolean get() = synced != null || file != null || type == "paragraph" && frames.isEmpty() && text == TOC

/** Equations in the line: code between two `$`. The spans are those of the code. */
val Line.math: List<Span> get() = if (type == "code_block") emptyList() else spans.filter { it.type == "code" && text.getOrNull(it.from - 1) == '$' && text.getOrNull(it.to) == '$' }

/** What makes a line a toggle, column or callout; a colour must not swallow it. */
fun signLength(text: String): Int = Regex("^[▾▸▥](?: |$)").find(text)?.value?.length ?: if (isCallout(text)) Regex("^\\S+\\s*").find(text)!!.value.length else 0

private val LINKS = Regex("""(^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\2|\z)|(`+)(?!`)[^\n]*?[^`\n]\3(?!`))|(?<![!\\])\[((?:[^\[\]\\\n]|\\.)*)]\(/s/([\w-]{1,64})\)""", RegexOption.MULTILINE)

/** Whether every `{` has its `}`. The library that draws equations guesses where one is missing; the web shows an error. */
fun balancedTex(tex: String): Boolean = Regex("""\\.|[{}]""").findAll(tex).fold(0) { n, m -> if (n < 0) n else when (m.value) { "{" -> n + 1; "}" -> n - 1; else -> n } } == 0

/** For Markdown that leaves the app: links to pages get the title these have now; `title` answers `null` for pages one cannot see. Code stays. */
fun withCurrentTitles(md: String, title: (id: String) -> String?): String = LINKS.replace(md) { m ->
    val id = m.groupValues[5]
    val new = if (id.isEmpty()) "" else linkText(title(id).orEmpty())
    if (new.isEmpty()) m.value else "[${if (m.groupValues[4].startsWith("$SYNCED ")) "$SYNCED " else ""}${new.replace(Regex("""[\\`*_~]"""), """\\$0""")}](${pageHref(id)})"
}
