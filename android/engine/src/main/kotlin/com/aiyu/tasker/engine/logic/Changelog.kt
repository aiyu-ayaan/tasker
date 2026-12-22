package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/** Undecided, a line, or on purpose none. */
enum class ChangelogState { Open, Entry, None }

fun changelogState(changelog: String, skip: Boolean): ChangelogState =
    if (skip) ChangelogState.None else if (changelog.isNotBlank()) ChangelogState.Entry else ChangelogState.Open

private val ChangelogTask.state: ChangelogState get() = changelogState(changelog, changelogSkip)

sealed interface ChangelogItem {
    val id: String
    val order: Double
    data class Heading(val heading: ReleaseHeading) : ChangelogItem {
        override val id: String get() = heading.id
        override val order: Double get() = heading.order
    }
    data class Entry(val task: ChangelogTask) : ChangelogItem {
        override val id: String get() = task.id
        override val order: Double get() = task.changelogOrder
        /** Only then the line is in the finished changelog. */
        val done: Boolean get() = task.status == SetStatus.Done
    }
}

/** `undecided`: done, but without a decision yet. */
data class Changelog(val items: List<ChangelogItem>, val undecided: List<ChangelogTask>)

fun buildChangelog(tasks: List<ChangelogTask>, headings: List<ReleaseHeading>): Changelog {
    val byId = tasks.associateBy { it.id }
    val kidsOf = tasks.filter { it.parentId != null }.groupBy { it.parentId }
    // A subtask inherits the decision of the task above it.
    fun inherits(t: ChangelogTask): Boolean {
        val seen = hashSetOf(t.id)
        var p = byId[t.parentId]
        while (p != null && seen.add(p.id)) {
            if (p.state != ChangelogState.Open) return true
            p = byId[p.parentId]
        }
        return false
    }
    // If all subtasks are decided, so is the task above them.
    fun resolved(t: ChangelogTask): Boolean =
        t.state != ChangelogState.Open || kidsOf[t.id].orEmpty().let { ks -> ks.isNotEmpty() && ks.all(::resolved) }
    val items = headings.map { ChangelogItem.Heading(it) } + tasks.filter { it.state == ChangelogState.Entry }.map { ChangelogItem.Entry(it) }
    return Changelog(
        items.sortedWith(compareBy<ChangelogItem> { it.order }.thenBy(idOrder) { it.id }),
        tasks.filter { it.status == SetStatus.Done && !resolved(it) && !inherits(it) },
    )
}

/** The finished changelog as Markdown: only what is done, and no heading with nothing below it. */
fun changelogMarkdown(release: Release, items: List<ChangelogItem>, noVersion: String, untitled: String): String {
    val out = mutableListOf("## " + releaseLabel(release).ifEmpty { noVersion })
    if (release.desc.isNotBlank()) out += listOf("", release.desc.trim())
    var pending: String? = null
    var listOpen = false
    for (item in items) when (item) {
        is ChangelogItem.Heading -> pending = item.heading.title.trim().ifEmpty { untitled }
        is ChangelogItem.Entry -> if (item.done) {
            if (pending != null) out += listOf("", "### $pending", "") else if (!listOpen) out += ""
            pending = null
            listOpen = true
            out += "- " + item.task.changelog.trim()
        }
    }
    return out.joinToString("\n") + "\n"
}

/** After moving `id` before `beforeId` (or to the end): only the places that change. */
fun reorderChangelog(items: List<ChangelogItem>, id: String, beforeId: String?): List<Pair<ChangelogItem, Double>> {
    val moving = items.find { it.id == id }
    if (moving == null || id == beforeId) return emptyList()
    val rest = items.filter { it.id != id }.toMutableList()
    rest.add(rest.indexOfFirst { it.id == beforeId }.let { if (it < 0) rest.size else it }, moving)
    // The places there are get dealt out again, so everything stays below what is added later.
    val orders = items.map { it.order }.sorted()
    val distinct = orders.zipWithNext().all { (a, b) -> b > a }
    return rest.mapIndexed { i, item -> item to if (distinct) orders[i] else i + 1.0 }.filter { (item, order) -> order != item.order }
}
