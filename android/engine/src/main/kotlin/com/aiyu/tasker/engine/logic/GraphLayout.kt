package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.GraphPoint
import kotlin.math.abs
import kotlin.math.hypot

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

/* ---- The course of the arrows, right-angled as on the desktop (`src/client/ui/graphElk.ts`) */

/** How far an arrow runs straight before it turns, and how close it may pass a card. */
private const val STUB = 12.0
private const val CLEAR = 4.0

/** Does the line start downwards, out of the lower edge of a card? */
fun startsVertical(route: List<GraphPoint>): Boolean = route.size > 1 && route[0].x == route[1].x

/** Sets the bends of a stored course between the real ends. */
fun fitRoute(route: List<GraphPoint>, source: GraphPoint, target: GraphPoint): List<GraphPoint> {
    val bends = route.drop(1).dropLast(1).toMutableList()
    if (bends.isNotEmpty()) {
        bends[0] = if (startsVertical(route)) bends[0].copy(x = source.x) else bends[0].copy(y = source.y)
        bends[bends.lastIndex] = bends.last().copy(y = target.y)
    }
    return listOf(source) + bends + target
}

/** A rounded corner: the line runs to [from], then curves around [corner] to [to]. */
data class Corner(val from: GraphPoint, val corner: GraphPoint, val to: GraphPoint)

fun roundedCorners(points: List<GraphPoint>, radius: Double = 8.0): List<Corner> = (1 until points.size - 1).map { i ->
    val (a, b, c) = points.subList(i - 1, i + 2)
    val r = minOf(radius, hypot(b.x - a.x, b.y - a.y) / 2, hypot(c.x - b.x, c.y - b.y) / 2)
    fun toward(to: GraphPoint): GraphPoint {
        val l = hypot(to.x - b.x, to.y - b.y).takeIf { it > 0 } ?: 1.0
        return GraphPoint(b.x + (to.x - b.x) / l * r, b.y + (to.y - b.y) / l * r)
    }
    Corner(toward(a), b, toward(c))
}

/**
 * From one card to another in right angles, past every card between. Cards are given by their upper left corner, all
 * [width] by [height]. [horizontal]: out of the right side and into the left one, as on the desktop; else out below and
 * into the top. [stored] is the course the desktop has arranged; it is taken while it still fits.
 * shortcut: at most one lane past the cards and arrows may share it; a grid search if large boards get hard to read.
 */
fun edgeRoute(from: GraphPoint, to: GraphPoint, cards: Collection<GraphPoint>, width: Double, height: Double, horizontal: Boolean, stored: List<GraphPoint>? = null): List<GraphPoint> {
    // Worked out from left to right; top to bottom is the same with the axes swapped.
    fun turn(p: GraphPoint) = if (horizontal) p else GraphPoint(p.y, p.x)
    val w = if (horizontal) width else height
    val h = if (horizontal) height else width
    val a = turn(from)
    val b = turn(to)
    val all = cards.map(::turn)
    val s = GraphPoint(a.x + w, a.y + h / 2)
    val t = GraphPoint(b.x, b.y + h / 2)
    fun free(path: List<GraphPoint>) = path.zipWithNext().all { (p, q) ->
        all.none { c ->
            val m = if (c == a || c == b) -1.0 else CLEAR
            maxOf(p.x, q.x) > c.x - m && minOf(p.x, q.x) < c.x + w + m && maxOf(p.y, q.y) > c.y - m && minOf(p.y, q.y) < c.y + h + m
        }
    }
    fun step(x: Double) = listOf(s, GraphPoint(x, s.y), GraphPoint(x, t.y), t)
    if (horizontal && stored != null && stored.size > 2 && !startsVertical(stored) && abs(stored[0].x - s.x) < 40) {
        fitRoute(stored, s, t).takeIf(::free)?.let { return it }
    }
    val middle = step((s.x + t.x) / 2)
    val direct = if (t.x > s.x) listOf(middle, step(s.x + STUB), step(t.x - STUB)).firstOrNull(::free) else null
    val path = direct ?: all.flatMap { listOf(it.y - STUB, it.y + h + STUB) }
        .sortedBy { abs(it - s.y) + abs(it - t.y) }
        .asSequence()
        .map { y -> listOf(s, GraphPoint(s.x + STUB, s.y), GraphPoint(s.x + STUB, y), GraphPoint(t.x - STUB, y), GraphPoint(t.x - STUB, t.y), t) }
        .firstOrNull(::free) ?: middle
    return path.map(::turn)
}
