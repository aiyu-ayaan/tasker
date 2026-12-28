package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Bootstrap
import com.aiyu.tasker.engine.model.NoteTypes
import com.aiyu.tasker.engine.model.Project
import com.aiyu.tasker.engine.model.ProjectMode

/** The two halves of the app. */
data class ProjectParts(val tasks: Boolean, val notes: Boolean)

/** What is in a project, whatever it was created for. */
fun projectContent(d: Bootstrap, projectId: String): ProjectParts = ProjectParts(
    tasks = d.tasks.any { it.projectId == projectId } || d.milestones.any { it.projectId == projectId } ||
        d.releases.any { it.projectId == projectId } || (d.archiveCounts[projectId] ?: 0) > 0,
    notes = d.notes.any { it.projectId == projectId },
)

/** A project and all under it, the project itself first (`withSubProjects` of the web). */
fun withSubProjects(projects: List<Project>, id: String): List<String> {
    val ids = mutableListOf(id)
    var i = 0
    while (i < ids.size) {
        val at = ids[i++]
        for (p in projects) if (p.parentId == at && p.id !in ids) ids += p.id
    }
    return ids
}

/** Which halves these projects show: what they were created for, plus whatever they contain. */
fun shownParts(d: Bootstrap, projects: List<Project>): ProjectParts = ProjectParts(
    tasks = projects.any { it.mode != ProjectMode.Notes || projectContent(d, it.id).tasks },
    notes = projects.any { it.mode != ProjectMode.Tasks || projectContent(d, it.id).notes },
)

/** The mode after one half was switched on or off; `null` if it has to stay: nothing would be left, or it has something in it, which would show anyway. */
fun ProjectMode.switched(tasks: Boolean, has: ProjectParts? = null): ProjectMode? {
    val part = if (tasks) ProjectMode.Tasks else ProjectMode.Notes
    if (this != ProjectMode.Both) return if (this == part) null else ProjectMode.Both
    return if (if (tasks) has?.tasks == true else has?.notes == true) null else if (tasks) ProjectMode.Notes else ProjectMode.Tasks
}

/** Whether new pages of this kind are offered. What is there already always shows. */
fun Project?.takesNote(canvas: Boolean): Boolean = this == null || noteTypes != if (canvas) NoteTypes.Page else NoteTypes.Canvas
