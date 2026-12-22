package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import java.util.concurrent.ConcurrentHashMap

/**
 * Port of `src/shared/workspace.ts`; the lookups there keep their names. An index over the data at one moment:
 * after a change it is built anew.
 */
class Workspace(data: Bootstrap) {
    val projects: List<Project> = data.projects
    val marks: List<Mark> = data.marks
    val groups: List<Group> = data.groups
    val releases: List<Release> = data.releases
    val stages: List<ReleaseStage> = data.stages
    val headings: List<ReleaseHeading> = data.headings
    val tasks: List<Task> = data.tasks
    val notes: List<Note> = data.notes

    /** Which pages mention a task or milestone, by its number. */
    val pagesByRef: Map<Int, List<Note>> by lazy { notesByRef(notes) }

    /** For each milestone the release it counts for, see [effectiveReleases]. */
    private val releaseOfMilestone = effectiveReleases(data.milestones, data.releases)

    /** `planned` says whether a milestone counts for a release, also through dependencies. */
    val milestones: List<Milestone> = data.milestones.map { m ->
        val planned = m.id in releaseOfMilestone
        if (m.planned == planned) m else m.copy(planned = planned)
    }

    private val taskById = tasks.associateBy { it.id }
    private val milestoneById = milestones.associateBy { it.id }
    private val groupById = groups.associateBy { it.id }
    private val projectById = projects.associateBy { it.id }
    private val markById = marks.associateBy { it.id }
    private val releaseById = releases.associateBy { it.id }
    private val stagesOfRelease = stages.sortedBy { it.order }.groupBy { it.releaseId }
    private val milestonesOfRelease = milestones
        .filter { it.id in releaseOfMilestone && !it.isArchived() }
        .sortedBy { it.qorder }
        .groupBy { releaseOfMilestone.getValue(it.id) }

    /** Archived things that are loaded along; they are not in [tasks]. */
    private val archivedById = data.archivedTasks.filter { it.id !in taskById }.associateBy { it.id }

    private val kidsOf: Map<String, List<Task>>
    private val allKidsOf: Map<String, List<Task>>
    private val rootsOfMilestone: Map<String, List<Task>>
    private val allRootsOfMilestone: Map<String, List<Task>>
    private val archivedRootsOfRelease: Map<String, List<Task>>
    private val assignedOfRelease: Map<String, List<Task>>
    private val stampedOfRelease: Map<String, List<Task>>
    private val blocksOf: Map<String, List<Task>>

    init {
        val active = tasks.filter { !it.isArchived() }.sortedBy { it.order }
        val away = archivedById.values.sortedBy { it.order }
        val all = (tasks + archivedById.values).sortedBy { it.order }
        kidsOf = active.filter { it.parentId != null }.groupBy { it.parentId!! }
        allKidsOf = all.filter { it.parentId != null }.groupBy { it.parentId!! }
        rootsOfMilestone = active.filter { it.parentId == null && it.milestoneId != null }.groupBy { it.milestoneId!! }
        allRootsOfMilestone = all.filter { it.parentId == null && it.milestoneId != null }.groupBy { it.milestoneId!! }
        // Loose roots that go out with a release: drawn into it, or stamped by the server.
        val loose = active.filter { it.parentId == null && it.milestoneId == null && !it.doc }
        assignedOfRelease = loose.filter { it.releaseId != null }.groupBy { it.releaseId!! }
        stampedOfRelease = loose.filter { it.releaseId == null && it.releasedIn != null }.groupBy { it.releasedIn!! }
        archivedRootsOfRelease = away
            .filter { it.parentId == null && it.milestoneId == null && (it.releaseId ?: it.releasedIn) != null }
            .groupBy { (it.releaseId ?: it.releasedIn)!! }
        val blocks = HashMap<String, MutableList<Task>>()
        for (t in tasks) for (d in t.deps) blocks.getOrPut(d) { mutableListOf() }.add(t)
        blocksOf = blocks
    }

    fun task(id: String?): Task? = id?.let(taskById::get)
    fun milestone(id: String?): Milestone? = id?.let(milestoneById::get)
    fun group(id: String?): Group? = id?.let(groupById::get)
    fun project(id: String?): Project? = id?.let(projectById::get)
    fun mark(id: String?): Mark? = id?.let(markById::get)
    fun release(id: String?): Release? = id?.let(releaseById::get)
    /** A task or a milestone. */
    fun item(id: String?): Item? = task(id) ?: milestone(id)

    /** The channels of a release, in order. */
    fun releaseStages(id: String): List<ReleaseStage> = stagesOfRelease[id].orEmpty()

    /** The release a milestone counts for: its own, or the one that needs it through dependencies. */
    fun releaseOf(m: Milestone): Release? = release(releaseOfMilestone[m.id])

    /** Active milestones of a release in planning order, those needed through dependencies included. */
    fun releaseMilestones(id: String): List<Milestone> = milestonesOfRelease[id].orEmpty()

    /** Active loose tasks drawn into the release; they count like a milestone. */
    fun releaseTasks(id: String): List<Task> = assignedOfRelease[id].orEmpty()

    /** Loose tasks stamped by the server: a bonus that does not count for "ready". */
    fun releaseStamped(id: String): List<Task> = stampedOfRelease[id].orEmpty()

    /** Active subtasks in order. */
    fun kids(id: String): List<Task> = kidsOf[id].orEmpty()
    fun archivedTask(id: String): Task? = archivedById[id]
    fun archivedReleaseRoots(id: String): List<Task> = archivedRootsOfRelease[id].orEmpty()

    /** Subtasks, archived ones included. */
    fun allKids(id: String): List<Task> = allKidsOf[id].orEmpty()
    fun msRoots(m: Milestone): List<Task> = rootsOfMilestone[m.id].orEmpty()
    fun msAllRoots(m: Milestone): List<Task> = allRootsOfMilestone[m.id].orEmpty()

    /** What counts: active subtasks and those archived as done. What was archived open is discarded. */
    fun countedKids(id: String): List<Task> = allKids(id).filter(::counted)
    fun msCounted(m: Milestone): List<Task> = msAllRoots(m).filter(::counted)

    private val finishedOf = ConcurrentHashMap<String, Boolean>()
    private fun counted(t: Task): Boolean = !t.isArchived() || finished(t)
    private fun finished(t: Task): Boolean = finishedOf[t.id] ?: run {
        val v = t.isDone() || countedKids(t.id).let { ks -> ks.isNotEmpty() && ks.all(::finished) }
        finishedOf[t.id] = v
        v
    }

    /** Tasks that depend on this task or milestone. */
    fun blocks(x: Entity): List<Task> = blocksOf[x.id].orEmpty()

    /** From the root down to the direct parent. */
    fun ancestors(t: Task): List<Task> {
        val out = ArrayDeque<Task>()
        val seen = hashSetOf(t.id)
        var p = task(t.parentId)
        while (p != null && seen.add(p.id)) {
            out.addFirst(p)
            p = task(p.parentId)
        }
        return out
    }

    fun root(t: Task): Task = if (t.parentId == null) t else ancestors(t).firstOrNull() ?: t

    /** All active descendants in tree order. */
    fun desc(t: Task): List<Task> = buildList {
        fun walk(x: Task) {
            for (k in kids(x.id)) {
                add(k)
                walk(k)
            }
        }
        walk(t)
    }

    /** Neither archived itself nor through a parent, nor through the milestone of its root. */
    fun isActive(t: Task): Boolean {
        if (t.isArchived()) return false
        val above = ancestors(t)
        if (above.any { it.isArchived() }) return false
        return milestone((above.firstOrNull() ?: t).milestoneId)?.isArchived() != true
    }

    /** The milestone of the root. */
    fun milestoneOf(t: Task): Milestone? = milestone(root(t).milestoneId)

    /** Design book sections are known by their root, subsections inherit it. */
    fun isDoc(t: Task): Boolean = root(t).doc

    fun plannedMilestones(): List<Milestone> = milestones.filter { it.planned && !it.isArchived() }.sortedBy { it.qorder }
}
