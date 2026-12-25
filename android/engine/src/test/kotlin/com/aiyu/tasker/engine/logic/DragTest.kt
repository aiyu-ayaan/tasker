package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

private fun t(id: String, order: Int, change: Task.() -> Task = { this }) = Task(id, order + 1, projectId = "p", title = id, order = order.toDouble()).change()
private fun TaskDrop?.s(key: String) = this!!.target[key]?.jsonPrimitive?.contentOrNull

class DragTest {
    private val ws = Workspace(
        Bootstrap(
            projects = listOf(Project("p", name = "p")),
            milestones = listOf(Milestone("m", 9, projectId = "p", title = "m")),
            tasks = listOf(t("a", 0), t("b", 1), t("c", 2), t("b1", 0) { copy(parentId = "b") }, t("b11", 0) { copy(parentId = "b1") }, t("in", 0) { copy(milestoneId = "m") }),
        ),
    )
    private fun row(id: String) = OutlineRow.OfTask(id, ws.task(id)!!, 1)
    private fun drop(id: String, onto: String, y: Float) = taskDrop(ws, id, row(onto), y)

    @Test fun `first and last among its siblings`() {
        assertEquals("0", drop("c", "a", 0.1f).s("index"))
        assertEquals("2", drop("a", "c", 0.9f).s("index"))
        assertEquals(NoteDrop.After, drop("a", "c", 0.9f)!!.where)
    }

    @Test fun `into a task, at the end of its subtasks, folded or not`() {
        val d = drop("a", "b", 0.5f)
        assertEquals(NoteDrop.Into, d!!.where)
        assertEquals("b", d.s("parentId"))
        assertEquals("1", d.s("index"))
    }

    @Test fun `not into itself or what is below it`() {
        for (y in listOf(0.1f, 0.5f, 0.9f)) {
            assertNull(drop("b", "b", y))
            assertNull(drop("b", "b1", y))
            assertNull(drop("b", "b11", y))
        }
    }

    @Test fun `a drop that changes nothing is none`() {
        assertNull(drop("a", "b", 0.1f))
        assertNull(drop("b", "a", 0.9f))
        assertNull(drop("b1", "b", 0.5f))
    }

    @Test fun `beside a nested task it takes over the parent`() {
        val d = drop("c", "b11", 0.9f)
        assertEquals("b1", d.s("parentId"))
        assertEquals("1", d.s("index"))
        assertNull(d!!.target["releaseId"])
        // Out again, to the top.
        assertNull(drop("b11", "a", 0.1f).s("parentId"))
    }

    @Test fun `into another milestone`() {
        val d = taskDrop(ws, "a", OutlineRow.OfMilestone("m", ws.milestone("m")!!), 0.5f)
        assertEquals("m", d.s("milestoneId"))
        assertEquals("1", d.s("index"))
        assertEquals("m", drop("a", "in", 0.1f).s("milestoneId"))
        assertNull(taskDrop(ws, "in", OutlineRow.OfMilestone("m", ws.milestone("m")!!), 0.5f))
    }

    @Test fun `not where one may only look`() {
        assertNull(taskDrop(ws, "a", row("c"), 0.9f) { false })
    }

    @Test fun `projects are renumbered, and never go under themselves`() {
        val own = listOf(Project("x", name = "x", order = 0.0), Project("y", name = "y", order = 1.0), Project("z", name = "z", parentId = "y", order = 2.0))
        assertEquals(listOf("y", "x"), projectDrop(own, "x", "y", NoteDrop.After).map { it.id })
        assertTrue(projectDrop(own, "y", "z", NoteDrop.Into).isEmpty())
        assertTrue(projectDrop(own, "x", "y", NoteDrop.Before).isEmpty())
        assertEquals("y", projectDrop(own, "x", "y", NoteDrop.Into).single().changes["parentId"])
    }

    @Test fun `a page stays put without a change`() {
        val notes = listOf(Note("n", projectId = "p", order = 0.0), Note("o", projectId = "p", order = 1.0))
        assertNull(noteDrop(notes, "n", "o", NoteDrop.Before))
        assertNotNull(noteDrop(notes, "n", "o", NoteDrop.After))
    }
}
