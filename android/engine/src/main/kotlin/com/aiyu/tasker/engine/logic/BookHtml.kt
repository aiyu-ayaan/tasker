package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Catalog
import com.aiyu.tasker.engine.model.Maturity
import com.aiyu.tasker.engine.text.*
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/* The design book as a page to print, with what the printed view of the desktop has (`DesignBook.tsx`). */

/** The words of the document, from the app's strings. */
data class PrintWords(val pillar: String, val glossary: String, val decision: String)

/**
 * What the document takes from outside. Pictures are answered with a `data:` address (the printer has neither the
 * session nor the key of a sealed project), `null` where there is none.
 */
class PrintSources(
    /** `$142`: how the desktop would name it, `null` if unknown. */
    val ref: (Int) -> String? = { null },
    val pageTitle: (String) -> String? = { null },
    val pageText: (String) -> String? = { null },
    val picture: (src: String) -> String? = { null },
    val drawing: (sectionId: String, name: String) -> String? = { _, _ -> null },
    val formula: (tex: String) -> String? = { null },
)

private val TONES = mapOf("gray" to "#5f6865", "brown" to "#7a4a2b", "orange" to "#a84b00", "yellow" to "#7d6000", "green" to "#256b41", "blue" to "#1f5f9f", "purple" to "#6a4aa8", "pink" to "#a8326f", "red" to "#b0301f")

private const val STYLE = """
body{font:11pt/1.5 sans-serif;color:#000;background:#fff;margin:0}
h1{font-size:24pt;margin:0 0 4pt}h2,h3,h4,h5,h6{break-after:avoid;margin:14pt 0 6pt}h2{font-size:17pt}h3{font-size:14pt}h4{font-size:12pt}h5,h6{font-size:11pt}
.num{color:#666;margin-right:8pt;font-weight:normal}.sub{color:#555}
section{position:relative;z-index:0}
.bg{position:absolute;left:0;top:0;width:100%;z-index:-1;opacity:.08;-webkit-mask-image:linear-gradient(to bottom,#000 55%,transparent)}
.pillar{border-left:3pt solid;padding-left:8pt;margin:8pt 0;break-inside:avoid}
img{max-width:100%}p{margin:6pt 0}
table{border-collapse:collapse;width:100%;margin:8pt 0}th,td{border:1px solid #bbb;padding:3pt 6pt;text-align:left;vertical-align:top}tr{break-inside:avoid}
pre{background:#f4f4f4;padding:8pt;white-space:pre-wrap;font-size:9pt}code{font-family:monospace;background:#f4f4f4}
blockquote{border-left:3pt solid #ccc;margin:8pt 0;padding-left:10pt;color:#333}
.box{border:1px solid #ccc;border-radius:5pt;padding:2pt 10pt;margin:8pt 0;break-inside:avoid}
ul.check{list-style:none;padding-left:14pt}.columns{display:flex;gap:14pt}.columns>div{flex:1;min-width:0}
dt{font-weight:bold;margin-top:8pt}dd{margin:0}.center{text-align:center}
"""

private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

private fun DocNode.str(key: String): String? = (attrs[key] as? JsonPrimitive)?.contentOrNull
private val DocNode.plain: String get() = text ?: content.joinToString("") { it.plain }

/** [onlySettled] leaves out every section that is not settled; pillars and glossary stay. [cover] is the project's picture. */
fun bookHtml(title: String, sub: String, cover: String?, book: Book, onlySettled: Boolean, words: PrintWords, from: PrintSources): String = buildString {
    fun behind(src: String?) = src?.let { "<img class=\"bg\" alt=\"\" src=\"${esc(it)}\">" }.orEmpty()
    append("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>${esc(title)}</title><style>$STYLE</style></head><body>")
    append("<section>${behind(cover)}<h1>${esc(title)}</h1><div class=\"sub\">${esc(sub)}</div>")
    book.pillars.forEachIndexed { i, p ->
        append("<div class=\"pillar\" style=\"border-color:${pillarColor(i)}\"><small>${esc(words.pillar)} ${pillarLetter(i)}</small><br><b>${esc(p.name)}</b><br>${esc(p.desc)}</div>")
    }
    append("</section>")
    for (s in book.sections) {
        if (onlySettled && s.maturity != Maturity.Settled) continue
        val h = "h${(s.level + 1).coerceAtMost(4)}"
        append("<section>${behind(s.task.coverImageId?.let { from.picture("/api/bilder/$it") })}<$h><span class=\"num\">§${s.num}</span>${esc(s.task.title)}</$h>")
        append(Writer(book.catalogs, s.id, words, from).page(s.task.desc, 0))
        append("</section>")
    }
    if (book.terms.isNotEmpty()) {
        append("<section><h2><span class=\"num\">A</span>${esc(words.glossary)}</h2><dl>")
        for (t in book.terms.sortedBy { it.term.lowercase() }) append("<dt>${esc(t.term)}</dt><dd>${esc(t.desc)}</dd>")
        append("</dl></section>")
    }
    append("</body></html>")
}

/** One text of the book as HTML. Nothing of it gets into the page unescaped. */
private class Writer(val catalogs: List<Catalog>, val sectionId: String, val words: PrintWords, val from: PrintSources) {
    fun page(markdown: String, depth: Int): String {
        val doc = parseMarkdown(markdown)
        return doc.content.joinToString("") { block(it, doc, depth) }
    }

    private fun blocks(all: List<DocNode>, doc: DocNode, depth: Int) = all.joinToString("") { block(it, doc, depth) }

    private fun block(n: DocNode, doc: DocNode, depth: Int): String = when (n.type) {
        "paragraph" -> paragraph(n, doc, depth)
        "heading" -> "h${(3 + (n.str("level")?.toIntOrNull() ?: 1)).coerceAtMost(6)}".let { "<$it>${inline(n.content)}</$it>" }
        "horizontal_rule" -> "<hr>"
        "code_block" -> (if (n.str("params")?.trim() == MATH) from.formula(n.plain)?.let { "<p class=\"center\">${formula(n.plain, it)}</p>" } else null) ?: "<pre>${esc(n.plain)}</pre>"
        "blockquote" -> (if (isCallout(n.content.first().plain)) "div class=\"box\"" to "div" else "blockquote" to "blockquote").let { (open, close) -> "<$open>${blocks(n.content, doc, depth)}</$close>" }
        "bullet_list", "ordered_list" -> list(n, doc, depth)
        "table" -> "<table>" + n.content.joinToString("") { row ->
            "<tr>" + row.content.joinToString("") { c ->
                val tag = if (c.type == "table_header") "th" else "td"
                val align = c.str("align")?.takeIf { it in listOf("left", "center", "right") }?.let { " style=\"text-align:$it\"" }.orEmpty()
                "<$tag$align>${inline(c.content)}</$tag>"
            } + "</tr>"
        } + "</table>"
        "question" -> "<div class=\"box\"><p><b>?</b> ${inline(n.content)}</p>${n.str("answer")?.let { "<p>→ ${esc(it)}</p>" }.orEmpty()}</div>"
        "decision" -> "<div class=\"box\"><p><b>${esc(words.decision)} ${esc(n.str("date").orEmpty())}</b> ${inline(n.content[0].content)}</p><p>${inline(n.content[1].content)}</p></div>"
        "embed" -> embed(n.str("kind").orEmpty(), n.str("name").orEmpty())
        else -> ""
    }

    private fun paragraph(n: DocNode, doc: DocNode, depth: Int): String {
        if (n.plain == TOC) return "<ul>" + doc.content.filter { it.type == "heading" }.joinToString("") { "<li>${esc(it.plain)}</li>" } + "</ul>"
        // A synced page stands here with its whole text; pages may hold each other, so only so deep.
        val link = n.content.getOrNull(0)?.takeIf { it.plain.startsWith("$SYNCED ") }?.marks?.find { it.type == "link" }
        val page = link?.let { pageIdOf((it.attrs["href"] as? JsonPrimitive)?.contentOrNull.orEmpty()) }
        if (page != null && depth < 2) from.pageText(page)?.let { return "<div>${page(it, depth + 1)}</div>" }
        return "<p>${inline(n.content)}</p>"
    }

    private fun list(n: DocNode, doc: DocNode, depth: Int): String {
        fun first(item: DocNode) = item.content.first().plain
        if (n.type == "bullet_list" && n.content.all { first(it) == COLUMN || first(it).startsWith("$COLUMN ") })
            return "<div class=\"columns\">" + n.content.joinToString("") { "<div>${blocks(unsigned(it.content, 2), doc, depth)}</div>" } + "</div>"
        val check = n.content.any { it.str("checked") != null }
        val tag = if (n.type == "ordered_list") "ol" else "ul"
        val start = n.str("order")?.toIntOrNull()?.takeIf { it != 1 }?.let { " start=\"$it\"" }.orEmpty()
        return "<$tag${if (check) " class=\"check\"" else start}>" + n.content.joinToString("") { item ->
            val box = when (item.str("checked")) { "true" -> "☑ "; "false" -> "☐ "; else -> "" }
            // Toggles are printed open.
            val content = if (toggleOpen(first(item)) != null) unsigned(item.content, 2) else item.content
            "<li>$box${blocks(content, doc, depth).replaceFirst("<p>", "").replaceFirst("</p>", "")}</li>"
        } + "</$tag>"
    }

    /** Without the sign at the start of the first line, which only says what the line is. */
    private fun unsigned(content: List<DocNode>, sign: Int): List<DocNode> {
        val line = content.first()
        var left = sign
        val text = line.content.map { n -> val t = n.text ?: return@map n; val cut = minOf(left, t.length); left -= cut; n.copy(text = t.substring(cut)) }
        return listOf(line.copy(content = text)) + content.drop(1)
    }

    private fun embed(kind: String, name: String): String {
        if (kind == "zeichnung") return from.drawing(sectionId, name)?.let { "<p><img alt=\"${esc(name)}\" src=\"${esc(it)}\"></p>" } ?: "<p>${esc(name)}</p>"
        val c = catalogs.find { it.name.equals(name.trim(), ignoreCase = true) }?.takeIf { it.columns.isNotEmpty() } ?: return "<p>${esc(name)}</p>"
        fun cell(v: String, type: String) = when {
            v.isEmpty() -> ""
            type == "task" -> esc(v.toIntOrNull()?.let(from.ref) ?: "$$v")
            type == "image" -> from.picture(v)?.let { "<img alt=\"\" style=\"max-height:60pt\" src=\"${esc(it)}\">" }.orEmpty()
            else -> esc(v)
        }
        return "<p><b>${esc(c.name)}</b></p><table><tr>" + c.columns.joinToString("") { "<th>${esc(it.name)}</th>" } + "</tr>" +
            c.rows.joinToString("") { r -> "<tr>" + c.columns.joinToString("") { "<td>${cell(r.cells[it.id]?.contentOrNull.orEmpty(), it.type)}</td>" } + "</tr>" } + "</table>"
    }

    private fun formula(tex: String, src: String) = "<img alt=\"${esc(tex)}\" style=\"vertical-align:middle;zoom:.5\" src=\"${esc(src)}\">"

    private fun inline(nodes: List<DocNode>): String {
        // `$` before and after code makes it an equation; the signs go.
        val texts = nodes.map { it.text.orEmpty() }.toMutableList()
        val math = HashMap<Int, String>()
        for (i in 1 until nodes.size - 1) {
            if (nodes[i].marks.none { it.type == "code" } || !texts[i - 1].endsWith("$") || !texts[i + 1].startsWith("$")) continue
            math[i] = from.formula(texts[i]) ?: continue
            texts[i - 1] = texts[i - 1].dropLast(1)
            texts[i + 1] = texts[i + 1].drop(1)
        }
        return nodes.indices.joinToString("") { i ->
            val n = nodes[i]
            math[i]?.let { return@joinToString formula(texts[i], it) }
            when (n.type) {
                "hard_break" -> "<br>"
                "ref" -> n.str("n")?.toIntOrNull().let { r -> r?.let(from.ref)?.let { "<i>${esc(it)}</i>" } ?: "$$r" }
                "image" -> from.picture(n.str("src").orEmpty())?.let { "<img alt=\"${esc(n.str("alt").orEmpty())}\" src=\"${esc(it)}\">" } ?: esc(n.str("alt").orEmpty())
                else -> marked(texts[i], n.marks)
            }
        }
    }

    private fun marked(text: String, marks: List<DocMark>): String = marks.asReversed().fold(esc(text).replace("\n", "<br>")) { inner, m ->
        when (m.type) {
            "em", "strong", "code" -> "<${m.type}>$inner</${m.type}>"
            "strike" -> "<s>$inner</s>"
            "link" -> {
                val href = (m.attrs["href"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                val colour = colourOf(href)
                val page = pageIdOf(href)
                when {
                    colour != null -> TONES.getValue(colour.name).let { "<span style=\"${if (colour.back) "background:${it}38" else "color:$it"}\">$inner</span>" }
                    page != null -> from.pageTitle(page)?.takeIf { !text.startsWith(SYNCED) }?.let(::esc) ?: inner
                    // Only addresses that lead somewhere outside; persons, buttons and files are their words.
                    Regex("^(https?:|mailto:)", RegexOption.IGNORE_CASE).containsMatchIn(href) -> "<a href=\"${esc(href)}\">$inner</a>"
                    else -> inner
                }
            }
            else -> inner
        }
    }
}
