package com.aiyu.tasker.editor

import com.aiyu.tasker.engine.text.aiSpot
import com.aiyu.tasker.engine.text.parseMarkdown
import com.aiyu.tasker.ui.AiQuestions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import org.junit.Assert.*
import org.junit.Test

class AiQuestionsTest {
    private val spot = aiSpot(parseMarkdown("A line"), listOf(0), 0, 0)

    @Test fun anAnswerStaysWithItsTextAndEndsWhenThatIsLeft() {
        val all = AiQuestions(CoroutineScope(Dispatchers.Unconfined))
        val pieces = Channel<String>(Channel.UNLIMITED)
        all.open("page", spot)
        val q = all["page"]!!
        all.ask(q, "continue", "") { take -> for (p in pieces) take(p); false }
        pieces.trySend("one ")
        all.keep(listOf("page", "task"))
        pieces.trySend("two")
        assertSame(q, all["page"])
        assertEquals("one two", q.asked!!.answer)
        assertNull(all["task"])

        all.keep(listOf("task"))
        assertNull(all["page"])
        assertTrue(q.job!!.isCancelled)
        assertFalse(q.asked!!.running)
    }
}
