package com.aiyu.tasker.engine.text

import org.junit.Assert.assertEquals
import org.junit.Test

class RangeTest {
    private fun doc(md: String) = parseMarkdown(md)
    private fun at(doc: DocNode, text: String, offset: Int) = Caret(linesOf(doc).first { it.text == text }.path, offset)
    private fun cut(md: String, from: String, a: Int, to: String, b: Int): String = doc(md).let { d -> serializeMarkdown(deleteRange(d, at(d, from, a), at(d, to, b)).doc).trim() }

    @Test fun joinsTheEnds() = assertEquals("onree", cut("one\n\ntwo\n\nthree", "one", 2, "three", 2))

    @Test fun listEntriesBelowMoveUp() = assertEquals("- ac\n- d", cut("- ab\n- c\n  - d", "ab", 1, "c", 0).replace("\n\n", "\n"))

    @Test fun cellsAreEmptiedNotRemoved() {
        val md = "a\n\n| h1 | h2 |\n| --- | --- |\n| c1 | c2 |"
        val d = doc(md)
        val out = deleteRange(d, at(d, "a", 0), at(d, "h2", 1)).doc
        assertEquals(listOf("", "", "2", "c1", "c2"), linesOf(out).map { it.text })
    }

    @Test fun wholeTableGoes() = assertEquals("ab", cut("ax\n\n| h |\n| --- |\n| c |\n\nyb", "ax", 1, "yb", 1))

    @Test fun copiesTheSelectionOnly() {
        val d = doc("# Title\n\n- **one**\n- two\n\nrest")
        assertEquals("# tle\n\n* **one**\n* tw", rangeMarkdown(d, at(d, "Title", 2), at(d, "two", 2)).replace("- ", "* "))
    }

    @Test fun marksAllThenNone() {
        val d = doc("**ab**\n\ncd")
        val a = at(d, "ab", 0)
        val b = at(d, "cd", 2)
        val bold = toggleRange(d, a, b, "strong")
        assertEquals("**ab**\n\n**cd**", serializeMarkdown(bold).trim())
        assertEquals("ab\n\ncd", serializeMarkdown(toggleRange(bold, a, b, "strong")).trim())
    }
}
