package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Bootstrap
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
