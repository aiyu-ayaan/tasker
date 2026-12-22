package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/** The task and its parents, the nearest first. */
private fun chain(ws: Workspace, t: Task): Sequence<Task> {
    val seen = HashSet<String>()
    return generateSequence(t) { ws.task(it.parentId) }.takeWhile { seen.add(it.id) }
}

/** The mark of a task, else that of the nearest parent. Derived, never stored. */
fun effectiveMark(ws: Workspace, t: Task): Mark? = chain(ws, t).firstNotNullOfOrNull { ws.mark(it.markId) }

/** The section of the design book a task belongs to, its own or that of the nearest parent. */
fun effectiveSection(ws: Workspace, t: Task): Task? = chain(ws, t).firstNotNullOfOrNull { ws.task(it.sectionId) }

/** Whose picture a card shows. */
sealed interface CoverFrom {
    data class OfTask(val task: Task) : CoverFrom
    data class OfMark(val mark: Mark) : CoverFrom
    data class OfSection(val section: Task) : CoverFrom
    /** `section` carries the label. */
    data class OfLabel(val tag: String, val section: Task) : CoverFrom
    data class OfProject(val project: Project) : CoverFrom
}

data class Cover(val imageId: String, val from: CoverFrom)

/** The picture of a section, else that of the nearest one above; with the section it belongs to. */
fun sectionCover(ws: Workspace, section: Task): Pair<String, Task>? =
    chain(ws, section).firstNotNullOfOrNull { x -> x.coverImageId?.let { it to x } }

/** The most specific picture: task and parents, mark, section, label of the section, project. */
fun effectiveCover(ws: Workspace, t: Task): Cover? {
    chain(ws, t).find { it.coverImageId != null }?.let { return Cover(it.coverImageId!!, CoverFrom.OfTask(it)) }
    effectiveMark(ws, t)?.let { m -> m.coverImageId?.let { return Cover(it, CoverFrom.OfMark(m)) } }
    val section = effectiveSection(ws, t)
    section?.let { sectionCover(ws, it) }?.let { (image, from) -> return Cover(image, CoverFrom.OfSection(from)) }
    val project = ws.project(t.projectId)
    section?.let { sectionLabel(ws, it) }?.let { (tag, from) ->
        project?.labelCovers?.get(tag)?.let { return Cover(it, CoverFrom.OfLabel(tag, from)) }
    }
    return project?.coverImageId?.let { Cover(it, CoverFrom.OfProject(project)) }
}

/** `section` is the one the label hangs on. */
data class SectionLabel(val tag: String, val section: Task)

/** The label of a section, else that of the nearest one above. */
fun sectionLabel(ws: Workspace, section: Task): SectionLabel? =
    chain(ws, section).firstNotNullOfOrNull { x -> x.tags.firstOrNull()?.let { SectionLabel(it, x) } }

/** `viaSection`: from the design book, else from a subtask. */
data class InheritedTag(val tag: String, val from: Task, val viaSection: Boolean)

data class EffectiveTags(val own: List<String>, val extra: List<InheritedTag>) {
    /** Own first, then the inherited ones. */
    val tags: List<String> get() = own + extra.map { it.tag }
}

private fun labelViaSection(ws: Workspace, t: Task): SectionLabel? =
    effectiveSection(ws, t)?.takeIf(ws::isActive)?.let { sectionLabel(ws, it) }

/** The labels these projects already use, sorted. */
fun projectTags(ws: Workspace, projectIds: Collection<String>): List<String> =
    ws.tasks.filter { it.projectId in projectIds }.flatMapTo(sortedSetOf()) { it.tags }.toList()

/** Labels come down from the section of the design book and up from the subtasks. A section only inherits from above. */
fun effectiveTags(ws: Workspace, t: Task): EffectiveTags {
    val extra = LinkedHashMap<String, InheritedTag>()
    fun push(tag: String, from: Task, viaSection: Boolean) {
        if (tag !in t.tags && tag !in extra) extra[tag] = InheritedTag(tag, from, viaSection)
    }
    if (t.doc) {
        if (t.tags.isEmpty()) ws.task(t.parentId)?.let { sectionLabel(ws, it) }?.let { push(it.tag, it.section, true) }
    } else {
        labelViaSection(ws, t)?.let { push(it.tag, it.section, true) }
        for (d in ws.desc(t)) {
            for (tag in d.tags) push(tag, d, false)
            if (d.sectionId != null) labelViaSection(ws, d)?.let { push(it.tag, d, false) }
        }
    }
    return EffectiveTags(t.tags, extra.values.toList())
}
