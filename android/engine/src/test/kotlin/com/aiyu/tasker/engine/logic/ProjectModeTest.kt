package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.NoteTypes
import com.aiyu.tasker.engine.model.Project
import com.aiyu.tasker.engine.model.ProjectMode.*
import org.junit.Assert.assertEquals
import org.junit.Test

class ProjectModeTest {
    @Test fun oneHalfAlwaysStaysOn() {
        assertEquals(Notes, Both.switched(tasks = true))
        assertEquals(Tasks, Both.switched(tasks = false))
        assertEquals(Both, Notes.switched(tasks = true))
        assertEquals(null, Notes.switched(tasks = false))
        assertEquals(null, Both.switched(tasks = true, ProjectParts(tasks = true, notes = false)))
        assertEquals(Tasks, Both.switched(tasks = false, ProjectParts(tasks = true, notes = false)))
    }

    @Test fun onlyTheKindsAProjectIsFor() = assertEquals(
        listOf(true to true, true to false, false to true),
        NoteTypes.entries.map { t -> Project("p", noteTypes = t).let { it.takesNote(false) to it.takesNote(true) } },
    )
}
