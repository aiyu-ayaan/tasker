package com.aiyu.tasker.engine.logic

val FAM_COLORS = listOf("#e8915a", "#e07aa8", "#5cc8d8", "#b6cf62", "#b89ae6", "#d9b36c", "#7aa8e6", "#e6d35a", "#8fd1a8", "#d98a8a")

/** A colour for each root task: first the active milestones and side quests, then the plan, drafts, unsorted, groups. */
fun familyColors(ws: Workspace, projectId: String): Map<String, String> {
    val roots = activeMilestones(ws, projectId).flatMap { m -> ws.msRoots(m).filter { !it.doc } } +
        sidequestRoots(ws, projectId) +
        plannedMilestones(ws, projectId).flatMap(ws::msRoots) +
        draftMilestones(ws, projectId).flatMap(ws::msRoots) +
        unsortedTasks(ws, projectId) +
        groupsOf(ws, projectId).flatMap { groupTasks(ws, it.id) }
    return roots.map { it.id }.distinct().withIndex().associate { (i, id) -> id to FAM_COLORS[i % FAM_COLORS.size] }
}

/** The hue of a label, from its name: same name, same colour. */
fun tagHue(tag: String): Int = tag.fold(0) { h, c -> (h * 31 + c.code) % 360 }
