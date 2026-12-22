package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Milestone
import com.aiyu.tasker.engine.model.Release

/**
 * For each milestone the release it counts for; those in none are missing. The explicit assignment always holds and
 * ends the chain. Otherwise it is the earliest release of the project whose milestones need it.
 */
fun effectiveReleases(milestones: List<Milestone>, releases: List<Release>): Map<String, String> {
    val byId = milestones.associateBy { it.id }
    val out = LinkedHashMap<String, String>()
    for (m in milestones) m.releaseId?.let { out[m.id] = it }
    for (r in releases.sortedWith(compareBy<Release> { it.order }.thenBy(idOrder) { it.id })) {
        val queue = milestones.filterTo(ArrayDeque()) { it.releaseId == r.id }
        while (queue.isNotEmpty()) {
            for (id in queue.removeLast().deps) {
                val dep = byId[id]
                if (dep == null || dep.projectId != r.projectId || id in out) continue
                out[id] = r.id
                queue.add(dep)
            }
        }
    }
    return out
}

/** Ids as `localeCompare` sorts them in the browser: signs, digits, letters; small before capital. */
internal val idOrder: Comparator<String> = Comparator { a, b ->
    fun weight(c: Char): Int = when {
        c == '_' -> 0
        c == '-' -> 1
        c.isDigit() -> c.code
        else -> c.lowercaseChar().code
    }
    for (i in 0 until minOf(a.length, b.length)) {
        val d = weight(a[i]) - weight(b[i])
        if (d != 0) return@Comparator d
    }
    if (a.length != b.length) a.length - b.length else b.compareTo(a)
}
