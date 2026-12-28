package com.aiyu.tasker.engine.canvas

import kotlin.math.*

/** The geometry of a canvas, without any drawing. Port of `src/shared/ink.ts`: both clients have to find the same. */

data class Box(val x: Double, val y: Double, val w: Double, val h: Double) {
    val right: Double get() = x + w
    val bottom: Double get() = y + h
    fun meets(b: Box): Boolean = x <= b.right && b.x <= right && y <= b.bottom && b.y <= bottom
    fun has(p: At, by: Double = 0.0): Boolean = p.x >= x - by && p.x <= right + by && p.y >= y - by && p.y <= bottom + by
    fun wider(by: Double) = Box(x - by, y - by, w + 2 * by, h + 2 * by)
}

fun dist(a: At, b: At): Double = hypot(a.x - b.x, a.y - b.y)

/** How far a point is from a stretch. */
fun distTo(p: At, a: At, b: At): Double {
    val dx = b.x - a.x
    val dy = b.y - a.y
    val len = dx * dx + dy * dy
    val t = if (len > 0) (((p.x - a.x) * dx + (p.y - a.y) * dy) / len).coerceIn(0.0, 1.0) else 0.0
    return hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

fun around(points: List<At>, by: Double = 0.0): Box {
    if (points.isEmpty()) return Box(0.0, 0.0, 0.0, 0.0)
    var x1 = Double.POSITIVE_INFINITY
    var y1 = Double.POSITIVE_INFINITY
    var x2 = Double.NEGATIVE_INFINITY
    var y2 = Double.NEGATIVE_INFINITY
    for (p in points) {
        x1 = min(x1, p.x)
        y1 = min(y1, p.y)
        x2 = max(x2, p.x)
        y2 = max(y2, p.y)
    }
    return Box(x1 - by, y1 - by, x2 - x1 + 2 * by, y2 - y1 + 2 * by)
}
fun boxOfAll(boxes: List<Box>): Box = around(boxes.flatMap { listOf(Pt(it.x, it.y), Pt(it.right, it.bottom)) })

/**
 * Points between those that are there, on a curve through all of them. Centripetal Catmull-Rom: unlike the plain one it
 * makes no bumps where some points are close together and others far apart.
 */
fun smooth(points: List<InkPoint>, step: Double = 3.0, most: Int = 64): List<InkPoint> {
    val out = ArrayList<InkPoint>(points.size * 2)
    if (points.isNotEmpty()) out += points[0]
    for (i in 0 until points.size - 1) {
        val p1 = points[i]
        val p2 = points[i + 1]
        val p0 = points.getOrElse(i - 1) { p1 }
        val p3 = points.getOrElse(i + 2) { p2 }
        val d = dist(p1, p2)
        val n = min(most, ceil(d / step).toInt())
        if (n > 1) {
            val b = sqrt(d)
            val a = sqrt(dist(p0, p1)).let { if (it > 0) it else b }
            val c = sqrt(dist(p2, p3)).let { if (it > 0) it else b }
            fun at(t: Double, v0: Double, v1: Double, v2: Double, v3: Double): Double {
                val m1 = v2 - v1 + b * ((v1 - v0) / a - (v2 - v0) / (a + b))
                val m2 = v2 - v1 + b * ((v3 - v2) / c - (v3 - v1) / (b + c))
                return (2 * (v1 - v2) + m1 + m2) * t * t * t + (3 * (v2 - v1) - 2 * m1 - m2) * t * t + m1 * t + v1
            }
            for (k in 1 until n) {
                val t = k.toDouble() / n
                out += InkPoint(at(t, p0.x, p1.x, p2.x, p3.x), at(t, p0.y, p1.y, p2.y, p3.y), p1.w + (p2.w - p1.w) * t)
            }
        }
        out += p2
    }
    return out
}

/**
 * A stroke without the steps of the sensor and the shaking of the hand: points at even distances ([step]), each the mean
 * of those around it. [soft]: how far around it that reaches; the width changes over a longer way. The ends stay.
 */
fun even(points: List<InkPoint>, step: Double, soft: Double): List<InkPoint> {
    if (points.size < 3) return points
    val all = arrayListOf(points[0])
    var left = step
    for (i in 0 until points.size - 1) {
        val a = points[i]
        val b = points[i + 1]
        val d = dist(a, b)
        var at = left
        while (at < d) {
            val t = at / d
            all += InkPoint(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.w + (b.w - a.w) * t)
            at += step
        }
        left = at - d
    }
    all += points.last()
    val last = all.size - 1
    fun weights(far: Double) = DoubleArray(ceil(far * 2.5 / step).toInt() + 1) { exp(-(it * step).pow(2) / (2 * far * far)) }
    val near = weights(soft)
    val wide = weights(soft * 4)
    return all.indices.map { i ->
        // As far to one side as to the other, or the ends would be drawn inwards.
        val n = min(i, last - i)
        var x = 0.0; var y = 0.0; var w = 0.0; var sum = 0.0; var sumW = 0.0
        for (k in -min(n, near.size - 1)..min(n, near.size - 1)) { val g = near[abs(k)]; x += g * all[i + k].x; y += g * all[i + k].y; sum += g }
        for (k in -min(n, wide.size - 1)..min(n, wide.size - 1)) { val g = wide[abs(k)]; w += g * all[i + k].w; sumW += g }
        InkPoint(x / sum, y / sum, w / sumW)
    }
}

/** The radius of the ink at a point. A marker is as wide everywhere. */
fun Ink.radius(w: Double): Double = size / 2 * if (tool == InkTool.Marker) 1.0 else .25 + .75 * w

class Dot(val x: Double, val y: Double, val r: Double)
/** [rings]: closed lines as x and y one after the other. */
class Outline(val rings: List<DoubleArray>, val dots: List<Dot>)

/**
 * The edge of a stroke: rings and dots that all turn the same way, to be filled together once. One ring goes along both
 * sides for as long as the stroke bends gently. Where it turns sharply a new one begins, with a dot at the joint.
 */
fun outline(ink: Ink, step: Double = 1.5): Outline {
    val p = ArrayList<InkPoint>()
    for (q in smooth(ink.points, step)) if (p.isEmpty() || dist(q, p.last()) > 1e-3) p += q
    val rings = ArrayList<DoubleArray>()
    val dots = ArrayList<Dot>()
    var there = ArrayList<Pt>()
    var back = ArrayList<Pt>()
    fun dot(q: InkPoint) { dots += Dot(q.x, q.y, ink.radius(q.w)) }
    fun side(q: InkPoint, nx: Double, ny: Double) {
        val r = ink.radius(q.w)
        there += Pt(q.x + nx * r, q.y + ny * r)
        back += Pt(q.x - nx * r, q.y - ny * r)
    }
    fun close() {
        val all = there + back.asReversed()
        rings += DoubleArray(all.size * 2) { if (it % 2 == 0) all[it / 2].x else all[it / 2].y }
        there = ArrayList()
        back = ArrayList()
    }
    dot(p[0])
    var ox = 0.0
    var oy = 0.0
    var before = 0.0
    for (i in 0 until p.size - 1) {
        val a = p[i]
        val b = p[i + 1]
        val len = dist(a, b)
        val nx = (b.y - a.y) / len
        val ny = (a.x - b.x) / len
        val turn = abs(atan2(ox * ny - oy * nx, ox * nx + oy * ny))
        if (i == 0) side(a, nx, ny)
        else if (turn < .5 && turn * ink.radius(a.w) < .8 * min(len, before)) {
            val m = hypot(ox + nx, oy + ny)
            side(a, (ox + nx) / m, (oy + ny) / m)
        } else {
            side(a, ox, oy)
            close()
            dot(a)
            side(a, nx, ny)
        }
        ox = nx
        oy = ny
        before = len
    }
    if (p.size > 1) {
        side(p.last(), ox, oy)
        close()
        dot(p.last())
    }
    return Outline(rings, dots)
}

/** The corners of the line of a shape, closed unless it is a line or an arrow. An ellipse has none. */
fun corners(kind: ShapeKind, x: Double, y: Double, x2: Double, y2: Double): List<Pt> {
    val l = min(x, x2)
    val r = max(x, x2)
    val t = min(y, y2)
    val b = max(y, y2)
    val cx = (l + r) / 2
    val cy = (t + b) / 2
    return when (kind) {
        ShapeKind.Rect -> listOf(Pt(l, t), Pt(r, t), Pt(r, b), Pt(l, b))
        ShapeKind.Triangle -> listOf(Pt(cx, t), Pt(r, b), Pt(l, b))
        ShapeKind.Diamond -> listOf(Pt(cx, t), Pt(r, cy), Pt(cx, b), Pt(l, cy))
        ShapeKind.Ellipse -> List(48) { Pt(cx + (r - l) / 2 * cos(it * PI / 24), cy + (b - t) / 2 * sin(it * PI / 24)) }
        ShapeKind.Line, ShapeKind.Arrow -> listOf(Pt(x, y), Pt(x2, y2))
    }
}
fun Shape.corners(): List<Pt> = corners(kind, x, y, x2, y2)

/** The two ends of the head of an arrow. */
fun Shape.arrowHead(): Pair<Pt, Pt> {
    val a = atan2(y2 - y, x2 - x)
    val len = min(8 + size * 3, hypot(x2 - x, y2 - y) / 2)
    fun end(b: Double) = Pt(x2 + len * cos(b), y2 + len * sin(b))
    return end(a + 2.6) to end(a - 2.6)
}

/** Where an item lies. The paper lies nowhere. */
fun boxOf(i: CanvasItem): Box = when (i) {
    is Ink -> around(i.points, i.size / 2)
    is Shape -> around(listOf(Pt(i.x, i.y), Pt(i.x2, i.y2)), i.size / 2)
    is Placed -> Box(i.x, i.y, i.w, i.h)
    is Paper -> Box(0.0, 0.0, 0.0, 0.0)
}

/** Whether something is at this place, as good as a finger or a pen can aim ([by]). */
fun hits(i: CanvasItem, p: At, by: Double, box: Box = boxOf(i)): Boolean {
    if (i is Paper || !box.has(p, by)) return false
    val line: List<At> = when (i) {
        is Ink -> i.points
        is Shape -> i.corners()
        else -> return true
    }
    if (i is Shape && i.fill && within(p, line)) return true
    val reach = by + (i as Drawn).size / 2
    if (line.size == 1) return dist(p, line[0]) <= reach
    val closed = i is Shape && !i.kind.open
    return line.indices.any { k -> (k + 1 < line.size || closed) && distTo(p, line[k], line[(k + 1) % line.size]) <= reach }
}

/** Whether a point is inside a loop. */
fun within(p: At, loop: List<At>): Boolean {
    var inside = false
    var b = loop.lastOrNull() ?: return false
    for (a in loop) {
        if (a.y > p.y != b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
        b = a
    }
    return inside
}

/** Whether the lasso caught it: most of a stroke, or the middle of anything else. */
fun caught(i: CanvasItem, loop: List<At>): Boolean = when (i) {
    is Paper -> false
    is Ink -> i.points.count { within(it, loop) } >= i.points.size * .6
    else -> boxOf(i).let { within(Pt(it.x + it.w / 2, it.y + it.h / 2), loop) }
}

/** What stays of a stroke when the eraser goes from [a] to [b]: `null` if it did not touch it. */
fun rub(i: Ink, a: At, b: At, r: Double, box: Box = boxOf(i)): List<Ink>? {
    if (!box.meets(Box(min(a.x, b.x), min(a.y, b.y), abs(a.x - b.x), abs(a.y - b.y)).wider(r))) return null
    val reach = r + i.size / 2
    val parts = mutableListOf(mutableListOf<InkPoint>())
    var touched = false
    // Closer together than the eraser is wide, so that it cannot slip between two points.
    for (p in smooth(i.points, max(1.0, r / 2), 4000)) {
        if (distTo(p, a, b) <= reach) {
            touched = true
            if (parts.last().isNotEmpty()) parts += mutableListOf<InkPoint>()
        } else parts.last() += p
    }
    return if (touched) parts.filter { it.size > 1 }.map { i.with(it.take(MAX_POINTS)) } else null
}

/** Moves by [dx], [dy] and then makes it larger or smaller by [k], seen from [from]. */
fun moved(i: CanvasItem, dx: Double, dy: Double, k: Double = 1.0, from: At = Pt(0.0, 0.0)): CanvasItem {
    fun x(v: Double) = from.x + (v + dx - from.x) * k
    fun y(v: Double) = from.y + (v + dy - from.y) * k
    return when (i) {
        is Paper -> i
        is Ink -> i.with(i.points.map { InkPoint(x(it.x), y(it.y), it.w) }, i.size * k)
        is Shape -> i.copy(x = x(i.x), y = y(i.y), x2 = x(i.x2), y2 = y(i.y2), size = i.size * k)
        is Words -> i.copy(x = x(i.x), y = y(i.y), w = i.w * k, h = i.h * k, size = i.size * k)
        is Sticky -> i.copy(x = x(i.x), y = y(i.y), w = i.w * k, h = i.h * k)
        is Photo -> i.copy(x = x(i.x), y = y(i.y), w = i.w * k, h = i.h * k)
        is Card -> i.copy(x = x(i.x), y = y(i.y), w = i.w * k, h = i.h * k)
    }
}

fun CanvasItem.at(z: Double): CanvasItem = when (this) {
    is Ink -> with(z = z)
    is Shape -> copy(z = z)
    is Words -> copy(z = z)
    is Sticky -> copy(z = z)
    is Photo -> copy(z = z)
    is Card -> copy(z = z)
    is Paper -> copy(z = z)
}

/** In another colour, or `null` if it has none. */
fun CanvasItem.colored(color: String): CanvasItem? = when (this) {
    is Ink -> with(color = color)
    is Shape -> copy(color = color)
    is Words -> copy(color = color)
    is Sticky -> if (color.isEmpty()) null else copy(color = color)
    else -> null
}

data class Found(val kind: ShapeKind, val x: Double, val y: Double, val x2: Double, val y2: Double)

/** The shape somebody meant with a stroke, or `null`: then it stays as it was drawn. */
fun shapeOf(points: List<At>): Found? {
    val box = around(points)
    val size = hypot(box.w, box.h)
    if (points.size < 3 || size < 16) return null
    val a = points.first()
    val b = points.last()
    if (dist(a, b) > size * .8 && points.all { distTo(it, a, b) < size * .05 }) return Found(ShapeKind.Line, a.x, a.y, b.x, b.y)
    if (dist(a, b) > size * .25) return null
    // Which of them has its line closest to all that was drawn, and nothing of its line far from it?
    var best: Found? = null
    var least = .045
    for (kind in listOf(ShapeKind.Ellipse, ShapeKind.Rect, ShapeKind.Triangle, ShapeKind.Diamond)) {
        val line = corners(kind, box.x, box.y, box.right, box.bottom)
        val off = points.sumOf { p -> line.indices.minOf { distTo(p, line[it], line[(it + 1) % line.size]) } } / points.size / size
        val missed = kind != ShapeKind.Ellipse && line.any { c -> points.minOf { dist(it, c) } > size * .16 }
        if (!missed && off < least) {
            best = Found(kind, box.x, box.y, box.right, box.bottom)
            least = off
        }
    }
    return best
}

/** [x], [y]: its middle on the canvas. */
data class Ruler(val x: Double, val y: Double, val angle: Double)

/** The way onto the edge of a ruler next to [p], or `null` if it is not close enough. [half]: half its width. */
fun Ruler.along(p: At, half: Double, near: Double): ((At) -> Pt)? {
    val c = cos(angle)
    val s = sin(angle)
    fun off(q: At) = (q.y - y) * c - (q.x - x) * s
    val d = off(p)
    if (abs(abs(d) - half) > near) return null
    val edge = if (d < 0) -half else half
    return { q -> val k = edge - off(q); Pt(q.x - k * s, q.y + k * c) }
}
