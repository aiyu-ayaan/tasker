package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TableCell
import org.commonmark.ext.gfm.tables.TableRow
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.*
import org.commonmark.parser.InlineParser
import org.commonmark.parser.Parser
import org.commonmark.parser.SourceLine
import org.commonmark.parser.SourceLines
import org.commonmark.parser.beta.InlineContentParser
import org.commonmark.parser.beta.InlineContentParserFactory
import org.commonmark.parser.beta.InlineParserState
import org.commonmark.parser.beta.ParsedInline
import org.commonmark.parser.block.*

/** Like `parseMarkdown` in `src/client/design/editor/markdown.ts`; empty text gives one empty line. */
fun parseMarkdown(text: String): DocNode {
    val blocks = blocksOf(parser.parse(text))
    return DocNode("doc", content = blocks.ifEmpty { listOf(PARAGRAPH) })
}

/** A page always ends with a line to write in. */
fun withTrailingLine(doc: DocNode): DocNode =
    if (doc.content.lastOrNull()?.type == "paragraph") doc else doc.copy(content = doc.content + PARAGRAPH)

internal val PARAGRAPH = DocNode("paragraph")
internal val HARD_BREAK = DocNode("hard_break")
internal val MARK_ORDER = listOf("linked", "link", "em", "strong", "strike", "code")

/* ------------------------------------------------------------ Blocks of our own */

private class Question : CustomBlock() { var answer: String? = null }
private class Decision(val date: String) : CustomBlock()
private class DecisionTitle : CustomBlock()
private class DecisionWhy : CustomBlock()
private class Embed(val kind: String, val name: String) : CustomBlock()
private class Ref(val n: Int) : CustomNode()
private class Linked(val ref: Int) : CustomNode()

private val QUESTION = Regex("""^[-*+][ \t]+\?(?:[ \t]+|\z)(.*)\z""")
private val ANSWER = Regex("""^(?:→|->)[ \t]?(.*)\z""")
private val DECISION = Regex("""^>[ \t]?\[!(?:Decision|Entscheidung)(?:[ \t]+([^\]]*))?][ \t]*(.*)\z""")
private val EMBED = Regex("""^!\[\[(zeichnung|katalog):([^\]\n]+)]][ \t]*\z""")

private val ParserState.rest: String get() = line.content.substring(nextNonSpaceIndex.coerceAtMost(line.content.length))
private fun InlineParser.parse(text: String, into: Node) = parse(SourceLines.of(text.split('\n').map { SourceLine.of(it, null) }), into)

/** `- ? question` with `  → answer` below. */
private class QuestionParser(private val text: String, private val column: Int) : AbstractBlockParser() {
    private val node = Question()
    private var second = true
    override fun getBlock() = node
    override fun parseInlines(p: InlineParser) = p.parse(text, node)
    override fun tryContinue(state: ParserState): BlockContinue? {
        val m = if (second && state.column + state.indent > column) ANSWER.find(state.rest) else null
        second = false
        node.answer = m?.groupValues?.get(1)?.trim() ?: return BlockContinue.none()
        return BlockContinue.atIndex(state.line.content.length)
    }
    class Factory : AbstractBlockParserFactory() {
        override fun tryStart(state: ParserState, matched: MatchedBlockParser): BlockStart? {
            val m = (if (state.indent < 4) QUESTION.find(state.rest) else null) ?: return BlockStart.none()
            return BlockStart.of(QuestionParser(m.groupValues[1].trim(), state.column + state.indent)).atIndex(state.line.content.length)
        }
    }
}

/** `> [!Decision date] title` and the reason in the lines below. */
private class DecisionParser(date: String, private val title: String) : AbstractBlockParser() {
    private val node = Decision(date)
    private val titleNode = DecisionTitle().also(node::appendChild)
    private val whyNode = DecisionWhy().also(node::appendChild)
    private val why = mutableListOf<String>()
    override fun getBlock() = node
    override fun parseInlines(p: InlineParser) {
        p.parse(title, titleNode)
        p.parse(why.joinToString("\n").trim(), whyNode)
    }
    override fun tryContinue(state: ParserState): BlockContinue? {
        if (!state.rest.startsWith('>')) return BlockContinue.none()
        why += state.rest.replace(Regex("^>[ \t]?"), "")
        return BlockContinue.atIndex(state.line.content.length)
    }
    class Factory : AbstractBlockParserFactory() {
        override fun tryStart(state: ParserState, matched: MatchedBlockParser): BlockStart? {
            val m = (if (state.indent < 4) DECISION.find(state.rest) else null) ?: return BlockStart.none()
            return BlockStart.of(DecisionParser(m.groupValues[1].trim(), m.groupValues[2].trim())).atIndex(state.line.content.length)
        }
    }
}

private class EmbedParser(kind: String, name: String) : AbstractBlockParser() {
    private val node = Embed(kind, name)
    override fun getBlock() = node
    override fun tryContinue(state: ParserState): BlockContinue? = BlockContinue.none()
    class Factory : AbstractBlockParserFactory() {
        override fun tryStart(state: ParserState, matched: MatchedBlockParser): BlockStart? {
            val m = (if (state.indent < 4) EMBED.find(state.rest) else null) ?: return BlockStart.none()
            return BlockStart.of(EmbedParser(m.groupValues[1], m.groupValues[2].trim())).atIndex(state.line.content.length)
        }
    }
}

/** What stands in the same line from here on. */
private fun InlineParserState.restOfLine(): String {
    val s = scanner()
    val start = s.position()
    val out = StringBuilder()
    while (s.hasNext() && s.peek() != '\n') { out.append(s.peek()); s.next() }
    s.setPosition(start)
    return out.toString()
}
private fun InlineParserState.take(node: Node, length: Int): ParsedInline {
    repeat(length) { scanner().next() }
    return ParsedInline.of(node, scanner().position())
}

/** `$142`, but not behind a letter or another `$`. */
private class RefParser : InlineContentParser {
    override fun tryParse(state: InlineParserState): ParsedInline? {
        val before = state.scanner().peekPreviousCodePoint()
        if (before == '$'.code || before == '_'.code || before < 128 && Character.isLetterOrDigit(before)) return ParsedInline.none()
        val m = Regex("""^\$([1-9][0-9]*)(?![A-Za-z0-9_$])""").find(state.restOfLine()) ?: return ParsedInline.none()
        val n = m.groupValues[1].toIntOrNull() ?: return ParsedInline.none()
        return state.take(Ref(n), m.value.length)
    }
    class Factory : InlineContentParserFactory {
        override fun getTriggerCharacters() = setOf('$')
        override fun create() = RefParser()
    }
}

/** `==text==($181)`: the place that task $181 was made of. */
private class LinkedParser : InlineContentParser {
    override fun tryParse(state: InlineParserState): ParsedInline? {
        val m = Regex("""^==([^\n]*?[^=\s\\]|[^=\s\\])==\(\$([1-9][0-9]*)\)""").find(state.restOfLine()) ?: return ParsedInline.none()
        val node = Linked(m.groupValues[2].toIntOrNull() ?: return ParsedInline.none())
        val text = m.groupValues[1]
        if (text.first().isWhitespace()) node.appendChild(Text(text.takeWhile(Char::isWhitespace)))
        val inner = inlineOnly.parse(text).firstChild
        while (inner?.firstChild != null) node.appendChild(inner.firstChild)
        return state.take(node, m.value.length)
    }
    class Factory : InlineContentParserFactory {
        override fun getTriggerCharacters() = setOf('=')
        override fun create() = LinkedParser()
    }
}

private fun builder() = Parser.builder()
    .customInlineContentParserFactory(RefParser.Factory())
    .customInlineContentParserFactory(LinkedParser.Factory())
private val strike = StrikethroughExtension.builder().requireTwoTildes(true).build()
private val inlineOnly: Parser = builder().enabledBlockTypes(emptySet()).extensions(listOf(strike)).build()
private val parser: Parser = builder()
    .extensions(listOf(strike, TablesExtension.create()))
    .customBlockParserFactory(QuestionParser.Factory())
    .customBlockParserFactory(DecisionParser.Factory())
    .customBlockParserFactory(EmbedParser.Factory())
    // HTML is text here.
    .enabledBlockTypes(setOf(Heading::class.java, ThematicBreak::class.java, FencedCodeBlock::class.java, IndentedCodeBlock::class.java, BlockQuote::class.java, ListBlock::class.java))
    .build()

/* ------------------------------------------------------------ Into the tree */

internal fun attrs(vararg pairs: Pair<String, Any?>): Map<String, JsonElement> = pairs.associate { (k, v) ->
    k to when (v) {
        null -> JsonNull
        is Boolean -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        else -> JsonPrimitive(v.toString())
    }
}

private val Node.children: Sequence<Node> get() = generateSequence(firstChild) { it.next }

private fun blocksOf(parent: Node): List<DocNode> = parent.children.flatMap(::block).toList()

private fun block(n: Node): Sequence<DocNode> = when (n) {
    is Paragraph -> inlinesOf(n).let { if (it.isEmpty()) emptySequence() else sequenceOf(DocNode("paragraph", content = it)) }
    is Heading -> sequenceOf(DocNode("heading", attrs("level" to n.level), inlinesOf(n)))
    is ThematicBreak -> sequenceOf(DocNode("horizontal_rule"))
    is FencedCodeBlock -> sequenceOf(code(n.info.orEmpty(), n.literal))
    is IndentedCodeBlock -> sequenceOf(code("", n.literal))
    is BlockQuote -> sequenceOf(DocNode("blockquote", content = blocksOf(n).ifEmpty { listOf(PARAGRAPH) }))
    is BulletList -> sequenceOf(DocNode("bullet_list", attrs("tight" to tight(n)), items(n)))
    is OrderedList -> sequenceOf(DocNode("ordered_list", attrs("order" to (n.markerStartNumber ?: 1), "tight" to tight(n)), items(n)))
    is TableBlock -> sequenceOf(DocNode("table", content = n.children.flatMap { it.children }.filterIsInstance<TableRow>().map(::row).toList()))
    is Question -> sequenceOf(DocNode("question", attrs("answer" to n.answer), inlinesOf(n)))
    is Decision -> sequenceOf(DocNode("decision", attrs("date" to n.date), listOf(
        DocNode("decision_title", content = inlinesOf(n.firstChild)),
        DocNode("decision_why", content = inlinesOf(n.lastChild)),
    )))
    is Embed -> sequenceOf(DocNode("embed", attrs("kind" to n.kind, "name" to n.name)))
    else -> emptySequence()
}

private fun code(info: String, literal: String): DocNode {
    val text = literal.removeSuffix("\n")
    return DocNode("code_block", attrs("params" to info), if (text.isEmpty()) emptyList() else listOf(DocNode("text", text = text)))
}

/** As the web app sees it: a list that begins with an empty entry is never tight. */
private fun tight(list: ListBlock) = list.isTight && list.firstChild?.firstChild is Paragraph

private val CHECK = Regex("""^\[([ xX])](?:[ \t]+|\z)""")

private fun items(list: ListBlock): List<DocNode> = list.children.map { item ->
    var blocks = blocksOf(item)
    var checked: Boolean? = null
    val first = blocks.firstOrNull()?.takeIf { it.type == "paragraph" }
    val text = first?.content?.first()
    val m = text?.takeIf { it.type == "text" && it.marks.isEmpty() }?.let { CHECK.find(it.text!!) }
    if (m != null) {
        checked = m.groupValues[1] != " "
        val rest = text.text!!.substring(m.value.length)
        blocks = listOf(first.copy(content = listOfNotNull(text.copy(text = rest).takeIf { rest.isNotEmpty() }) + first.content.drop(1))) + blocks.drop(1)
    } else if (first == null) blocks = listOf(PARAGRAPH) + blocks
    DocNode("list_item", attrs("checked" to checked), blocks)
}.toList()

private fun row(r: TableRow) = DocNode("table_row", content = r.children.filterIsInstance<TableCell>().map {
    DocNode(
        if (it.isHeader) "table_header" else "table_cell",
        attrs("colspan" to 1, "rowspan" to 1, "align" to it.alignment?.name?.lowercase()),
        inlinesOf(it),
    )
}.toList())

private fun inlinesOf(parent: Node): List<DocNode> {
    val out = mutableListOf<DocNode>()
    fun add(n: DocNode, marks: List<DocMark>) { out += n.copy(marks = marks) }
    fun walk(p: Node, marks: List<DocMark>) {
        fun with(type: String, attrs: Map<String, JsonElement> = emptyMap()) =
            (marks.filter { it.type != type || type == "linked" } + DocMark(type, JsonObject(attrs))).sortedBy { MARK_ORDER.indexOf(it.type) }
        for (n in p.children) when (n) {
            is Text -> add(DocNode("text", text = n.literal), marks)
            is HtmlInline -> add(DocNode("text", text = n.literal), marks)
            is Code -> add(DocNode("text", text = n.literal), with("code"))
            is SoftLineBreak, is HardLineBreak -> add(HARD_BREAK, marks)
            is Emphasis -> walk(n, with("em"))
            is StrongEmphasis -> walk(n, with("strong"))
            is Strikethrough -> walk(n, with("strike"))
            is Link -> walk(n, with("link", attrs("href" to n.destination, "title" to n.title?.ifEmpty { null })))
            is Linked -> walk(n, with("linked", attrs("ref" to n.ref)))
            is Ref -> add(DocNode("ref", attrs("n" to n.n)), marks)
            is Image -> add(DocNode("image", attrs("src" to n.destination, "alt" to alt(n), "title" to n.title?.ifEmpty { null })), marks)
        }
    }
    walk(parent, emptyList())
    return joined(out)
}

private fun alt(n: Image): String = n.children.takeWhile { it is Text }.joinToString("") { (it as Text).literal }

/** Neighbouring texts with the same marks are one. */
internal fun joined(nodes: List<DocNode>): List<DocNode> {
    val out = mutableListOf<DocNode>()
    for (n in nodes) {
        if (n.type == "text" && n.text.isNullOrEmpty()) continue
        val last = out.lastOrNull()
        if (n.type == "text" && last?.type == "text" && last.marks == n.marks) out[out.lastIndex] = last.copy(text = last.text + n.text)
        else out += n
    }
    return out
}
