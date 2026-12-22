package com.aiyu.tasker.engine.store

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StartingTest {
    private val open = TaskerState(Phase.Open("https://tasker.example.com"))

    @Test fun `the splash screen stays while an answer is on its way`() {
        assertTrue(TaskerState().starting)
        assertTrue(open.starting)
    }

    @Test fun `it leaves when there is something to show, or to say`() {
        assertFalse(TaskerState(Phase.NoServer).starting)
        assertFalse(TaskerState(Phase.Unreachable("https://tasker.example.com", "")).starting)
        assertFalse(open.copy(error = "no").starting)
        assertFalse(open.copy(signedOut = true).starting)
    }
}
