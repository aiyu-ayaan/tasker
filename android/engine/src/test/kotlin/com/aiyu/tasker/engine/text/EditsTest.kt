package com.aiyu.tasker.engine.text

import org.junit.Assert.*
import org.junit.Test
import kotlin.random.Random

class EditsTest {
    private fun doc(md: String) = parseMarkdown(md)
    /** Finds the line with `¦` in it, and takes the sign out. */
    private fun at(md: String): Pair<DocNode, Caret> {
        val doc = doc(md)
        val line = linesOf(doc).first { "¦" in it.text }
        val offset = line.text.indexOf('¦')
        return Edits.replace(doc, line.path, offset, offset + 1, "").doc to Caret(line.path, offset)
    }
    private fun show(e: Edited): String {
        val c = e.caret ?: return serializeMarkdown(e.doc)
        return serializeMarkdown(Edits.replace(e.doc, c.path, c.offset, c.offset, "¦").doc)
    }
    private fun check(before: String, after: String, edit: (DocNode, Caret) -> Edited) = at(before).let { (d, c) -> assertEquals(after, show(edit(d, c))) }

    @Test fun tabWalksThroughATable() {
        var doc = Edits.insertTable(DocNode("doc", content = listOf(DocNode("paragraph"))), listOf(0), "A", "B").doc
        fun tab(row: Int, column: Int) = Edits.nextCell(doc, listOf(0, row, column)).also { doc = it.doc }.caret!!
        assertEquals(Caret(listOf(0, 0, 1), 1), tab(0, 0))
        assertEquals(Caret(listOf(0, 1, 0), 0), tab(0, 1))
        assertEquals(Caret(listOf(0, 2, 0), 0), tab(1, 1))
        assertEquals(3, doc.content[0].content.size)
    }

    @Test fun `a diagram comes with a start and the caret at its end`() =
        check("a¦", "a\n\n```mermaid\nflowchart TD\n  a --> b¦\n```") { d, c -> Edits.insertCodeBlock(d, c.path, "mermaid", "flowchart TD\n  a --> b") }

    @Test fun `enter splits lines and goes on with lists`() {
        val enter = { d: DocNode, c: Caret -> Edits.enter(d, c) }
        check("one¦two", "one\n\n¦two", enter)
        check("### Head¦", "### Head\n\n¦", enter)
        check("- a¦b\n- c", "- a\n- ¦b\n- c", enter)
        check("- [x] a¦", "- [x] a\n- [ ] ¦", enter)
        check("- a\n- ¦", "- a\n\n¦", enter)
        check("- a\n  - ¦", "- a\n- ¦", enter)
        check("- ? a¦", "- ? a\n- ? ¦", enter)
        check("> a\n>\n> ¦", "> a\n\n¦", enter)
        check("| A¦ |\n| --- |\n| 1 |", "| A |\n| --- |\n| ¦1 |", enter)
        check("| A |\n| --- |\n| 1¦ |", "| A |\n| --- |\n| 1 |\n| ¦ |", enter)
        check("> [!Decision] a¦\n> b", "> [!Decision] a\n> ¦b", enter)
    }

    @Test fun `backspace takes back what a line is, then joins`() {
        val back = { d: DocNode, c: Caret -> Edits.backspace(d, c.path) }
        check("### ¦a", "¦a", back)
        check("- ? ¦a", "¦a", back)
        check("- a\n- ¦b", "- a\n\n¦b", back)
        check("- a\n  - ¦b\n  - c", "- a\n- ¦b\n  - c", back)
        check("a b\n\n¦c", "a b¦c", back)
        check("- a\n\n¦b", "- a¦b", back)
        check("---\n\n¦b", "¦b", back)
        check("¦a", "¦a", back)
    }

    @Test fun `letters keep the marks around them, links do not grow`() {
        val (d, c) = at("a **b¦** and $142 x")
        assertEquals("a **bc** and $142 x", serializeMarkdown(Edits.replace(d, c.path, c.offset, c.offset, "c").doc))
        val link = doc("[a](u)")
        assertEquals("[a](u)b", serializeMarkdown(Edits.replace(link, listOf(0), 1, 1, "b").doc))
        // A letter of a reference takes the whole reference with it.
        val ref = doc("x $142 y")
        assertEquals("x  y", serializeMarkdown(Edits.replace(ref, listOf(0), 5, 6, "").doc))
    }

    @Test fun `marks go on and off`() {
        val bold = Edits.toggleMark(doc("one two"), listOf(0), 4, 7, "strong").doc
        assertEquals("one **two**", serializeMarkdown(bold))
        assertEquals("one two", serializeMarkdown(Edits.toggleMark(bold, listOf(0), 4, 7, "strong").doc))
        assertEquals("one ==**two**==($9)", serializeMarkdown(Edits.link(bold, listOf(0), 4, 7, 9).doc))
        assertEquals("[one](https://x) two", serializeMarkdown(Edits.setLink(doc("one two"), listOf(0), 0, 3, "https://x").doc))
    }

    @Test fun `signs at the start of a line`() {
        fun typed(text: String, md: String = "") = doc(md).let { d ->
            val line = linesOf(d).last()
            val e = Edits.replace(d, line.path, 0, 0, text)
            Edits.shortcut(e.doc, e.caret!!)?.let(::show)
        }
        assertEquals("- ¦", typed("- "))
        assertEquals("3. ¦", typed("3. "))
        assertEquals("- [x] ¦", typed("[x] "))
        assertEquals("- ? ¦", typed("? "))
        assertEquals("## ¦", typed("## "))
        assertEquals("> ¦", typed("> "))
        assertEquals("---\n\n¦", typed("---"))
        assertEquals("a **bold**¦", typed("a **bold**")?.replace("bold¦**", "bold**¦"))
        assertEquals("a →¦", typed("a ->"))
        assertNull(typed("plain "))
        assertEquals("- a\n- ¦", typed("- ", "- a\n\nx")?.removeSuffix("x"))
    }

    @Test fun `kinds change and come back`() {
        val (d, c) = at("- a\n- b¦\n- c")
        assertEquals("- a\n\n### b¦\n\n- c", show(Edits.setKind(d, c.path, BlockKind.Heading3)))
        assertEquals("1. a\n2. b¦\n3. c", show(Edits.setKind(d, c.path, BlockKind.Numbered)))
        assertEquals("- a\n\nb¦\n\n- c", show(Edits.setKind(d, c.path, BlockKind.Bullet)))
        for (k in BlockKind.entries) {
            val p = doc("some text")
            val there = Edits.setKind(p, listOf(0), k)
            assertEquals(k, Edits.kindOf(linesOf(there.doc)[0]))
            if (k != BlockKind.Paragraph) assertEquals("$k", p, Edits.setKind(there.doc, there.caret!!.path, k).doc)
        }
    }

    @Test fun `indent and outdent undo each other`() {
        val (d, c) = at("- a\n- b¦\n- c")
        val inside = Edits.indent(d, c)
        assertEquals("- a\n  - b¦\n- c", show(inside))
        assertEquals("- a\n- b¦\n- c", show(Edits.outdent(inside.doc, inside.caret!!)))
    }

    @Test fun `pasting several lines`() {
        check("a¦b", "a\n\n- x\n- y\n\n¦b") { d, c -> Edits.paste(d, c.path, c.offset, c.offset, "- x\n- y") }
    }

    @Test fun `offsets on the wire count a reference once`() {
        val line = linesOf(doc("a $142 b $7"))[0]
        assertEquals(listOf(0, 1, 2, 3, 4, 5, 6, 7), listOf(0, 1, 2, 6, 7, 8, 9, 11).map { Edits.toDocOffset(line, it) })
        assertEquals(listOf(0, 1, 2, 6, 7, 8, 9, 11), (0..7).map { Edits.toLineOffset(line, it) })
    }

    /** Anything in any place must leave a page that the web app's schema accepts, with the caret in a line of it. */
    @Test fun `random editing never breaks the page`() {
        val random = Random(4)
        val seed = javaClass.getResource("/markdown-cases.json")!!.readText().let { kotlinx.serialization.json.Json.parseToJsonElement(it) as kotlinx.serialization.json.JsonArray }
            .map { ((it as kotlinx.serialization.json.JsonObject)["text"] as kotlinx.serialization.json.JsonPrimitive).content }
        repeat(1500) { round ->
            var doc = parseMarkdown(seed[round % seed.size])
            repeat(12) {
                val line = linesOf(doc).random(random)
                val writable = line.type !in setOf("horizontal_rule", "embed")
                val at = Caret(line.path, random.nextInt(line.text.length + 1))
                val cell = line.frames.lastOrNull() is Frame.Cell
                val step = random.nextInt(21)
                val e = runCatching {
                    when {
                        !writable -> Edits.removeBlock(doc, line.path)
                        step == 0 -> Edits.enter(doc, at)
                        step == 1 -> Edits.backspace(doc, line.path)
                        step == 2 -> Edits.indent(doc, at)
                        step == 3 -> Edits.outdent(doc, at)
                        step == 4 -> Edits.setKind(doc, line.path, BlockKind.entries.random(random))
                        step == 5 -> Edits.moveBlock(doc, line.path, if (random.nextBoolean()) 1 else -1)
                        step == 6 -> Edits.insertTable(doc, line.path, "A", "B")
                        step == 7 -> Edits.insertDecision(doc, line.path, "01.01.2027")
                        step == 8 -> Edits.toggleMark(doc, line.path, 0, line.text.length, listOf("em", "code", "strong").random(random))
                        step == 9 -> Edits.paste(doc, line.path, at.offset, at.offset, seed.random(random))
                        step == 10 && cell -> Edits.removeRow(doc, line.path)
                        step == 11 && cell -> Edits.removeColumn(doc, line.path)
                        step == 12 && cell -> Edits.addColumn(doc, line.path)
                        step == 13 -> Edits.removeBlock(doc, line.path)
                        step == 14 -> Edits.insertRef(doc, at, 142)
                        step == 16 -> Edits.insertColumns(doc, line.path, 2)
                        step == 17 -> Edits.setColour(doc, line.path, 0, line.text.length, Colour("red", false))
                        step == 18 -> Edits.addTodo(doc, line.path, "x", at)
                        step == 19 -> Edits.setToggle(doc, line.path)
                        step == 15 -> Edits.shortcut(doc, at) ?: Edits.replace(doc, line.path, at.offset, line.text.length, "")
                        else -> Edits.replace(doc, line.path, minOf(at.offset, 2), at.offset, "x\ny")
                    }
                }.getOrElse { throw AssertionError("step $step at $at in $doc", it) }
                val wrong = invalid(e.doc)
                assertNull("step $step at $at: $wrong\nbefore $doc\nafter ${e.doc}", wrong)
                e.caret?.let { c ->
                    val there = linesOf(e.doc).find { it.path == c.path }
                    assertTrue("step $step at $at: caret $c\nbefore $doc\nafter ${e.doc}", there != null && c.offset <= there.text.length)
                }
                doc = e.doc
            }
        }
    }

    private val blocks = setOf("paragraph", "heading", "blockquote", "horizontal_rule", "code_block", "table", "bullet_list", "ordered_list", "question", "decision", "embed")
    private fun invalid(n: DocNode): String? {
        val kids = n.content.map { it.type }
        val ok = when (n.type) {
            "doc", "blockquote" -> kids.isNotEmpty() && kids.all { it in blocks }
            "bullet_list", "ordered_list" -> kids.isNotEmpty() && kids.all { it == "list_item" }
            "list_item" -> kids.firstOrNull() == "paragraph" && kids.all { it in blocks }
            "table" -> kids.isNotEmpty() && kids.all { it == "table_row" }
            "table_row" -> kids.isNotEmpty() && kids.all { it == "table_cell" || it == "table_header" }
            "decision" -> kids == listOf("decision_title", "decision_why")
            "code_block" -> kids.all { it == "text" } && n.content.all { it.marks.isEmpty() }
            "text" -> !n.text.isNullOrEmpty()
            "horizontal_rule", "embed", "hard_break", "ref", "image" -> kids.isEmpty()
            else -> kids.all { it == "text" || it == "hard_break" || it == "ref" || it == "image" }
        }
        return if (ok) n.content.firstNotNullOfOrNull(::invalid) else "${n.type} with $kids"
    }

    @Test fun `toggles, callouts and links to pages`() {
        check("a¦", "- ▾ a¦") { d, c -> Edits.setToggle(d, c.path) }
        check("- [ ] a¦", "- ▾ a¦") { d, c -> Edits.setToggle(d, c.path) }
        check("# a¦", "> 💡 a¦") { d, c -> Edits.setCallout(d, c.path) }
        check("> a¦", "> 💡 a¦") { d, c -> Edits.setCallout(d, c.path) }
        // An open toggle goes on inside; a closed one keeps what is folded away.
        check("- ▾ More¦In", "- ▾ More\n\n  ¦In") { d, c -> Edits.enter(d, c) }
        check("- ▾ More\n\n  In\n\n  ¦\n- b", "- ▾ More\n\n  In\n\n¦\n\n- b") { d, c -> Edits.enter(d, c) }
        check("- ▸ More¦Next\n\n  In", "- ▸ More\n\n  In\n\n- ¦Next") { d, c -> Edits.enter(d, c) }
        check("- ▾ More\n\n  In¦", "- ▸ More¦\n\n  In") { d, c -> Edits.flipToggle(d, listOf(0, 0), c) }
        check("- a¦\n- b", "- a¦\n- a\n- b") { d, c -> Edits.duplicateBlock(d, c) }
        check("See ¦.", "See [Page](/s/n1) ¦.") { d, c -> Edits.insertLink(d, c, pageHref("n1"), "Page") }

        val lines = linesOf(doc("- ▸ More\n\n  In\n- ▾ Open\n\n  Shown\n\nEnd"))
        assertEquals(listOf("▸ More", "▾ Open", "Shown", "End"), shownLines(lines).map { it.text })
        assertTrue(isCallout("💡 a") && isCallout("⚠️ a") && !isCallout("a 💡") && !isCallout("") && !isCallout("1"))
        assertEquals("n1", pageIdOf("/s/n1"))
        assertNull(pageIdOf("/s/n1/../x"))
    }

    @Test fun `addresses of our own`() {
        for (c in COLOURS) for (back in listOf(true, false)) assertEquals(Colour(c, back), colourOf(colourHref(Colour(c, back))))
        assertEquals("color:red-bg", colourHref(Colour("red", true)))
        assertNull(colourOf("color:mauve")); assertNull(colourOf("https://red"))
        assertEquals("button:task?title=Call%20Bob%20%281%2B1%29%20%26%20%E2%9C%93%21", buttonHref("task", "Call Bob (1+1) & ✓!"))
        assertEquals(ButtonAction("task", "Call Bob (1+1) & ✓!"), buttonOf(buttonHref("task", "Call Bob (1+1) & ✓!")))
        assertEquals("a+b", buttonOf("button:todo?title=a+b")?.title)
        assertNull(buttonOf("button:task?title=%")); assertNull(buttonOf("button:task"))
        assertEquals("u1", personIdOf(personHref("u1"))); assertNull(personIdOf("person:a/b"))
        assertTrue(listOf("color:red", "Button:x", "person:1").all(::isOwnAddress) && !isOwnAddress("https://person:1"))
        assertEquals(listOf(FileKind.Video, FileKind.Audio, FileKind.Other), listOf("mov", "ogg", "html").map { fileOf("/api/files/a-1.$it")?.kind })
        assertNull(fileOf("https://x/api/files/a.mp4")); assertNull(fileOf("/api/files/../a.mp4"))
    }

    @Test fun `every new block survives being saved`() {
        for (md in listOf("[text](color:red) and [b](color:blue-bg)", "```math\n\\frac{a}{b}\n```", "Is \$`E=mc^2`\$ .", "- ▥ a\n\n  - x\n\n- ▥ b", "[⟳ Title](/s/n1)",
            "[Go](button:task?title=Call%20Bob%20%281%29)", "Ask [@Ann](person:u1) now", "[a b.mp4](/api/files/f1.mp4)")) assertEquals(md, serializeMarkdown(doc(md)))
        fun line(md: String) = linesOf(doc(md))[0]
        assertEquals("n1", line("[⟳ Title](/s/n1)").synced); assertNull(line("[Title](/s/n1)").synced); assertNull(line("x [⟳ Title](/s/n1)").synced)
        assertEquals("f1", line("[a.mp4](/api/files/f1.mp4)").file?.id); assertNull(line("[a.mp4](/api/files/f1.mp4) x").file)
        assertEquals(listOf(4 to 10), line("Is \$`E=mc^2`\$ .").math.map { it.from to it.to }); assertTrue(line("a `b` c").math.isEmpty())
        assertEquals("[New](/s/a) [⟳ New](/s/a) [x](/s/b)", withCurrentTitles("[Old](/s/a) [⟳ Old](/s/a) [x](/s/b)") { id -> "N[e]w".takeIf { id == "a" } })
        for (t in listOf("`[Old](/s/a)`", "```\n[Old](/s/a)\n```", "![Old](/s/a)")) assertEquals(t, withCurrentTitles(t) { "N" })
        assertEquals("[*x \\*y\\*](/s/a)".replaceFirst("*", ""), withCurrentTitles("[Old](/s/a)") { "x *y*" })
        assertEquals(listOf(2, 2, 3, 3, 0), listOf("▾ a", "▥ a", "💡 a", "⚠️ a", "a").map(::signLength))
    }

    @Test fun `colours leave real links alone`() {
        val d = doc("- ▾ one [two](https://x) three")
        val red = Edits.setColour(d, listOf(0, 0, 0), 2, 15, Colour("red", false)).doc
        assertEquals("- ▾ [one ](color:red)[two](https://x)[ three](color:red)", serializeMarkdown(red))
        assertEquals(d, Edits.setColour(red, listOf(0, 0, 0), 2, 15, null).doc)
    }

    @Test fun `columns`() {
        check("¦", "- ▥ ¦\n- ▥ ") { d, c -> Edits.insertColumns(d, c.path, 2) }
        check("- ▥ one¦two\n- ▥ b", "- ▥ one\n\n  ¦two\n- ▥ b") { d, c -> Edits.enter(d, c) }
        check("- ▥ one\n\n  two\n\n  ¦\n- ▥ b", "- ▥ one\n\n  two\n\n- ▥ b\n\n¦") { d, c -> Edits.enter(d, c) }
        check("- ▥ a\n\n  b¦\n- ▥ c", "- ▥ a\n\n  - b¦\n\n- ▥ c") { d, c -> Edits.setKind(d, c.path, BlockKind.Bullet) }
        check("- ▥ a¦\n- ▥ c", "- ▥ \n\n  ### a¦\n- ▥ c") { d, c -> Edits.setKind(d, c.path, BlockKind.Heading3) }
        check("- ▥ ¦a\n- ▥ c", "¦a\n\nc") { d, c -> Edits.dropColumn(d, c.path.dropLast(1)) }
        check("- ▥ a\n- ▥ ¦x", "- ▥ a¦") { d, c -> Edits.replace(d, c.path, 2, 3, "").doc.let { Edits.dropColumn(it, c.path.dropLast(1)) } }
        val typed = Edits.insertColumns(doc(""), listOf(0), 2).let { Edits.replace(it.doc, it.caret!!.path, 2, 2, "a") }
        val left = Edits.enter(typed.doc, typed.caret!!).let { Edits.enter(it.doc, it.caret!!) }
        assertEquals(2 to Caret(listOf(1), 0), left.doc.content.size to left.caret)
        assertEquals(listOf(0, 0, 1), linesOf(doc("- ▥\n\n  b\n- ▥ c")).map { (it.frames.last() as Frame.Bullet).column })
        assertNull((linesOf(doc("- ▥ a\n- b"))[0].frames.last() as Frame.Bullet).column)
    }

    @Test fun `what a button adds`() {
        val md = "[Go](button:todo?title=x)\n\nend¦"
        check(md, "[Go](button:todo?title=x)\n\n- [ ] x\n\nend¦") { d, c -> Edits.addTodo(d, listOf(0), "x", c) }
        check("[Go](button:todo?title=x)\n\n- [x] old¦", "[Go](button:todo?title=x)\n\n- [ ] x\n- [x] old¦") { d, c -> Edits.addTodo(d, listOf(0), "x", c) }
        check(md, "[Go](button:todo?title=x)\n\n$7\n\nend¦") { d, c -> Edits.addRefBelow(d, listOf(0), 7, c) }
        check("[a.pdf](/api/files/f.pdf)\n\nb\n\n¦c", "[a.pdf](/api/files/f.pdf)\n\nb¦c") { d, c -> Edits.backspace(d, c.path) }
        check("[a.pdf](/api/files/f.pdf)\n\n¦c", "¦c") { d, c -> Edits.backspace(d, c.path) }
    }
}
