package com.aiyu.tasker.engine.logic

/** An arrow from `source` to `target`: `target` needs `source`. */
data class Edge(val source: String, val target: String)

/** All that is needed by the seeds and all that waits for them, directly or not. */
fun dependencyScope(seeds: Collection<String>, edges: List<Edge>): Set<String> {
    val out = LinkedHashSet(seeds)
    fun walk(next: Map<String, List<String>>) {
        val seen = seeds.toHashSet()
        val queue = ArrayDeque(seeds)
        while (queue.isNotEmpty()) for (id in next[queue.removeLast()].orEmpty()) {
            if (!seen.add(id)) continue
            out += id
            queue += id
        }
    }
    walk(edges.groupBy({ it.target }, { it.source }))
    walk(edges.groupBy({ it.source }, { it.target }))
    return out
}

/**
 * The silent arrows from a task to its subtasks, only where they show something: none where another way leads there,
 * where the arrow exists already, or where it would close a circle.
 */
fun impliedEdges(pairs: List<Edge>, edges: List<Edge>): List<Edge> {
    val next = (edges + pairs).groupBy({ it.source }, { it.target }).mapValues { it.value.toSet() }
    val real = edges.toSet()
    fun reaches(from: String, to: String, skip: String? = null): Boolean {
        val seen = hashSetOf(from)
        val queue = ArrayDeque(listOf(from))
        while (queue.isNotEmpty()) {
            val at = queue.removeLast()
            for (n in next[at].orEmpty()) {
                if (at == skip && n == to) continue
                if (n == to) return true
                if (seen.add(n)) queue += n
            }
        }
        return false
    }
    return pairs.filter { it !in real && !reaches(it.target, it.source) && !reaches(it.source, it.target, it.source) }
}
