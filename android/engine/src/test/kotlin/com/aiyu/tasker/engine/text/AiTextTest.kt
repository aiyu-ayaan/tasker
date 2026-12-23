package com.aiyu.tasker.engine.text

import org.junit.Assert.*
import org.junit.Test

class AiTextTest {
    /** `«` and `»` mark the selection, `¦` alone the caret. */
    private fun at(md: String): Pair<DocNode, AiSpot> {
        val line = linesOf(parseMarkdown(md)).first { l -> l.text.any { it in "«¦" } }
        val doc = parseMarkdown(md.filter { it !in "«»¦" })
        val caret = line.text.indexOf('¦')
        return doc to if (caret >= 0) aiSpot(doc, line.path, caret, caret) else aiSpot(doc, line.path, line.text.indexOf('«'), line.text.indexOf('»') - 1)
    }
    private fun replaced(md: String, answer: String): String? = at(md).let { (d, s) -> replaceWithAnswer(d, s, answer)?.let { serializeMarkdown(it.doc) } }
    private fun inserted(md: String, answer: String): String = at(md).let { (d, s) -> serializeMarkdown(insertAnswer(d, s, answer).doc) }

    @Test fun `an answer takes the place of the selection, and what is around it stays what it is`() {
        assertEquals("One a **bold** ${'$'}12 three", replaced("One «two» three", "a **bold** ${'$'}12"))
        assertEquals("## New title\n\nText", replaced("## «Old title»\n\nText", "## New title"))
        assertEquals("- a\n- B\n- c", replaced("- a\n- «b»\n- c", "- B"))
        assertEquals("- [ ] B\n- [x] c", replaced("- [ ] «b»\n- [x] c", "B"))
        assertEquals("- a\n- one\n- two\n  - below\n- c", replaced("- a\n- «b»\n  - below\n- c", "- one\n- two"))
        assertEquals("Eins\n\nZwei\n\nThree", replaced("«One»\n\nThree", "Eins\n\nZwei"))
        assertEquals("a\n\nEins\n\nZwei\n\nc", replaced("a «b» c", "Eins\n\nZwei"))
        assertEquals("| A |\n| --- |\n| one two |", replaced("| A |\n| --- |\n| «x» |", "one\n\ntwo"))
    }

    @Test fun `it goes below what was selected, or into the empty line`() {
        assertEquals("One\n\nA\n\n- b\n\nTwo", inserted("«One»\n\nTwo", "A\n\n- b"))
        assertEquals("- a\n- b\n\nA\n\nEnd", inserted("- «a»\n- b\n\nEnd", "A"))
        val empty = parseMarkdown("")
        assertEquals("# A\n\nB", serializeMarkdown(insertAnswer(empty, aiSpot(empty, listOf(0), 0, 0), "# A\n\nB").doc))
    }

    @Test fun `it follows its line, and does not write over what somebody changed in it`() {
        val (_, spot) = at("One «two» three")
        assertEquals("Zero\n\nOne TWO three", serializeMarkdown(replaceWithAnswer(parseMarkdown("Zero\n\nOne two three"), spot, "TWO")!!.doc))
        assertNull(replaceWithAnswer(parseMarkdown("One twoX three"), spot, "TWO"))
        assertNull(replaceWithAnswer(parseMarkdown("Other"), spot, "TWO"))
        assertEquals("Other\n\nTWO", serializeMarkdown(insertAnswer(parseMarkdown("Other"), spot, "TWO").doc))
    }

    @Test fun `what the AI gets`() {
        assertEquals("**two** ${'$'}3", at("One «**two** ${'$'}3» x").second.markdown)
        assertTrue(at("```js\n«let a»;\n```").second.isCode)
        val (doc, spot) = at("# T\n\nOne¦\n\nTwo")
        assertTrue(spot.isPage)
        assertEquals("# T\n\nOne", aiPage(doc, spot, true))
        assertEquals("# T\n\nOne\n\nTwo", aiPage(doc, spot, false))
    }
}
