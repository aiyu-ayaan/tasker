package com.aiyu.tasker.editor

import com.aiyu.tasker.engine.logic.doneLast
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.live.LivePageState
import com.aiyu.tasker.engine.text.*
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.*
import org.junit.Test

/** A page in memory; [other] writes in it as somebody else does. */
private class FakePage(text: String) : LivePage {
    override val id = "p"
    override val state = MutableStateFlow(LivePageState(doc = parseMarkdown(text), canWrite = true))
    val text: String get() = linesOf(state.value.doc!!).first().text
    override fun edit(doc: DocNode, base: Int): Boolean {
        if (state.value.remote != base) return false
        state.value = state.value.copy(doc = doc)
        return true
    }
    fun other(at: Int, letters: String) {
        state.value = state.value.let { it.copy(doc = Edits.replace(it.doc!!, listOf(0), at, at, letters).doc, remote = it.remote + 1, caret = it.caret?.let { c -> if (at < c.offset) c.copy(offset = c.offset + letters.length) else c }) }
    }
    override fun setCaret(caret: Caret?) { state.value = state.value.copy(caret = caret) }
    override fun setPlace(at: String?) {}
    override fun undo() {}
    override fun redo() {}
    override fun leave() {}
}

class EditorStateTest {
    private fun open(page: FakePage, caret: Int) = EditorState().apply { this.page = page; absorb(page.state.value); focus(listOf(0), caret) }

    /** What the keyboard does: it puts a letter where the caret is in the text it knows. */
    private fun EditorState.key(c: String) {
        val (t, at) = input.text to input.selection.end
        typed(listOf(0), TextFieldValue(t.substring(0, at) + c + t.substring(at), TextRange(at + c.length)))
    }

    @Test fun whileOneTypesTheFieldIsLeftAloneAndNothingIsLost() {
        val page = FakePage("Same line:")
        val e = open(page, 10)
        for (i in 0..9) {
            e.key("$i")
            // Whether the change is seen before the next key or not.
            page.other(page.text.length, "w")
            if (i % 2 == 0) e.absorb(page.state.value)
            assertEquals("the keyboard must not notice", START + "Same line:" + (0..i).joinToString(""), e.input.text)
        }
        e.absorb(page.state.value)
        assertEquals((0..9).joinToString(""), page.text.filter(Char::isDigit))
        assertEquals(10, page.text.count { it == 'w' })
        assertTrue(e.behind)
        e.catchUp()
        assertFalse(e.behind)
        assertEquals(START + page.text, e.input.text)
        assertEquals("the caret stays behind the last letter", '9', e.input.text[e.input.selection.end - 1])
    }

    @Test fun deletingAndWritingWhereOthersPutTextInFront() {
        val page = FakePage("abcdef")
        val e = open(page, 3)
        e.key("X")
        page.other(0, "zz")
        e.absorb(page.state.value)
        // Backspace, in the text the keyboard knows.
        e.typed(listOf(0), TextFieldValue(START + "abcdef", TextRange(4)))
        assertEquals("zzabcdef", page.text)
        e.key("Y")
        assertEquals("zzabcYdef", page.text)
        // What the line shows meanwhile fits its field.
        assertEquals("abcYdef", e.asShown(e.line!!).text)
        e.act { doc, c -> Edits.replace(doc, c.path, c.offset, c.offset, "!") }
        assertEquals("zzabcY!def", page.text)
        assertEquals(START + page.text, e.input.text)
    }

    @Test fun aBackspaceReportedTwiceTakesOnlyTheEmptyLine() {
        // Below a line of text the caret goes up; below a rule the next line moves up to the caret.
        for ((above, at) in listOf("one" to 1, "one\n\n---" to 2)) {
            val page = FakePage("$above\n\ntwo")
            page.state.value = page.state.value.let { it.copy(doc = it.doc!!.copy(content = it.doc!!.content.toMutableList().apply { add(at, DocNode("paragraph")) })) }
            val e = open(page, 3).apply { focus(listOf(at), 0) }
            val drawn = e.turn
            repeat(2) { e.typed(listOf(at), TextFieldValue("", TextRange(0)), drawn) }
            assertEquals(parseMarkdown("$above\n\ntwo"), page.state.value.doc)
        }
    }

    @Test fun whenTheLineIsGoneOneWritesOnInTheOneBefore() {
        val page = FakePage("one\n\n- a\n- b")
        val e = EditorState().apply { this.page = page; absorb(page.state.value); focus(listOf(1, 1, 0), 1) }
        page.state.value = page.state.value.let { it.copy(doc = parseMarkdown("one"), caret = null, remote = it.remote + 1) }
        e.absorb(page.state.value)
        assertEquals(listOf(0), e.path)
        assertEquals(START + "one", e.input.text)
        assertEquals(4, e.input.selection.end)
    }

    @Test fun afterAPauseTheTextOfOthersShowsAtOnce() {
        val page = FakePage("abc")
        val e = open(page, 3)
        page.other(0, "x")
        e.absorb(page.state.value)
        assertEquals(START + "xabc", e.input.text)
    }

    /** Done entries are shown last: Backspace must not move the words of an open line into one of them. */
    @Test fun backspaceNeverJoinsAnOpenLineIntoADoneOne() {
        val e = EditorState().apply { writable = true; load("- [x] a\n- [x] b\n- [ ] c") }
        e.focus(e.lines.first { it.text == "c" }.path, 0)
        repeat(3) {
            e.order = doneLast(e.lines, false).map { l -> l.path }
            e.typed(e.path!!, TextFieldValue(e.input.text.removePrefix(START), TextRange(0)), e.turn)
        }
        assertEquals(listOf("a", "b", "c"), e.lines.map { it.text }.filter { it.isNotEmpty() })
    }

    @Test fun typingOverASelectionOfLinesReplacesItInOneStep() {
        val e = EditorState().apply { writable = true; load("one\n\ntwo\n\nthree") }
        val (first, last) = e.lines.first().path to e.lines.last().path
        e.focus(first, 2)
        e.selectLines()
        e.extendTo(Caret(last, 2))
        e.typed(first, TextFieldValue(START + "onXe", TextRange(4)))
        assertEquals(listOf("onXree"), e.lines.map { it.text })
        assertNull(e.range)
        e.undo()
        assertEquals(listOf("one", "two", "three"), e.lines.map { it.text })
    }

    @Test fun aChangeByOthersAtAnEndDropsTheSelection() {
        val page = FakePage("Same line:")
        val e = open(page, 2)
        e.selectLines()
        page.other(0, "w")
        e.absorb(page.state.value)
        assertNull(e.range)
    }
}
