package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.logic.DwellSteps
import com.aiyu.tasker.engine.logic.dwellSteps
import com.aiyu.tasker.engine.model.DwellState
import com.aiyu.tasker.engine.logic.changeProps
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** The same cases as `src/client/dwell.test.ts`. */
class DwellTest {
    @Test
    fun `a change is counted by what was done, never by what was written`() {
        val status = JsonObject(mapOf("status" to JsonPrimitive("done")))
        val title = JsonObject(mapOf("title" to JsonPrimitive("secret")))
        assertEquals(mapOf<String, Any>("action" to "edit", "kind" to "task", "field" to "status", "status" to "done"), changeProps("edit", "task", status))
        assertEquals(mapOf<String, Any>("action" to "edit", "kind" to "task", "field" to "title"), changeProps("edit", "task", title))
    }

    @Test
    fun `an answer is told once, and never one person's to another`() {
        val ask = DwellState("https://d", "app", analytics = true)
        val yes = ask.copy(agreed = true)
        val no = ask.copy(agreed = false)
        assertEquals(DwellSteps(false, null, null), dwellSteps(null, "a", ask))
        assertEquals(DwellSteps(false, true, "a yes"), dwellSteps(null, "a", yes))
        assertEquals(DwellSteps(false, null, "a yes"), dwellSteps("a yes", "a", yes))
        assertEquals(DwellSteps(false, false, "a no"), dwellSteps("a yes", "a", no))
        assertEquals(DwellSteps(false, false, "a no"), dwellSteps("a yes", "a", yes.copy(analytics = false)))
        assertEquals(DwellSteps(true, false, null), dwellSteps("a yes", "b", ask))
        assertEquals(DwellSteps(true, null, null), dwellSteps("a no", "b", ask))
        assertEquals(DwellSteps(true, true, "b yes"), dwellSteps("a yes", "b", yes))
        assertEquals(DwellSteps(true, false, "b no"), dwellSteps("a no", "b", no))
    }
}
