package com.aiyu.tasker.plan

import androidx.compose.ui.unit.dp
import com.aiyu.tasker.ui.parts.wheel
import kotlin.math.pow
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.*
import com.aiyu.tasker.engine.logic.Edge
import com.aiyu.tasker.engine.logic.roundedCorners
import com.aiyu.tasker.engine.model.GraphPoint

val NODE_W = 172.dp
val NODE_H = 92.dp

/** How an arrow looks. */
data class Wire(val color: Color, val width: Float = 3f, val dashed: Boolean = false)

/**
 * What needs nothing stands on top, everything else below what it waits for; in each row the ones that hang together
 * lie close (two sweeps over the mean place of the neighbours). In units of one node.
 * shortcut: no bends around nodes, take ELK's algorithm if large boards get hard to read.
 */
internal fun layers(ids: List<String>, edges: List<Edge>): Map<String, Offset> {
    val known = ids.toSet()
    val before = edges.filter { it.source in known && it.target in known }.groupBy({ it.target }, { it.source })
    val after = edges.filter { it.source in known && it.target in known }.groupBy({ it.source }, { it.target })
    val depth = HashMap<String, Int>()
    fun depthOf(id: String, path: Set<String>): Int = depth[id] ?: ((before[id].orEmpty().filter { it !in path }.maxOfOrNull { depthOf(it, path + id) } ?: -1) + 1).also { depth[id] = it }
    for (id in ids) depthOf(id, setOf(id))
    val lone = ids.filter { before[it] == null && after[it] == null }
    val rows = (ids - lone.toSet()).groupBy { depth.getValue(it) }.toSortedMap().values.map { it.toMutableList() }
    val x = HashMap<String, Float>()
    fun place() = rows.forEach { row -> row.forEachIndexed { i, id -> x[id] = i - (row.size - 1) / 2f } }
    place()
    repeat(4) { round ->
        val near = if (round % 2 == 0) before else after
        for (row in if (round % 2 == 0) rows else rows.asReversed()) { row.sortBy { id -> near[id]?.map { x.getValue(it) }?.average()?.toFloat() ?: x.getValue(id) }; row.forEachIndexed { i, id -> x[id] = i - (row.size - 1) / 2f } }
    }
    val out = HashMap<String, Offset>()
    rows.forEachIndexed { y, row -> for (id in row) out[id] = Offset(x.getValue(id), y.toFloat()) }
    // What hangs together with nothing stands in a block below.
    val wide = maxOf(2, rows.maxOfOrNull { it.size } ?: 2).coerceAtMost(4)
    lone.forEachIndexed { i, id -> out[id] = Offset(i % wide - (wide - 1) / 2f, rows.size + (i / wide).toFloat()) }
    return out
}

/** A line in right angles with rounded corners. */
private fun elbowed(points: List<GraphPoint>, density: Float) = Path().apply {
    fun x(p: GraphPoint) = p.x.toFloat() * density
    fun y(p: GraphPoint) = p.y.toFloat() * density
    moveTo(x(points.first()), y(points.first()))
    for (c in roundedCorners(points)) { lineTo(x(c.from), y(c.from)); quadraticTo(x(c.corner), y(c.corner), x(c.to), y(c.to)) }
    lineTo(x(points.last()), y(points.last()))
}

/** A sheet to move and zoom with two fingers or one. [at] are the places in dp; [onMove] gets a node held and dragged. */
@Composable
internal fun Board(at: Map<String, Offset>, edges: List<Pair<Edge, Wire>>, modifier: Modifier = Modifier, onMove: ((String, Offset) -> Unit)? = null, focus: String? = null, routes: Map<Edge, List<GraphPoint>> = emptyMap(), node: @Composable (String) -> Unit) {
    var size by remember { mutableStateOf(IntSize.Zero) }
    var zoom by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    val density = LocalDensity.current.density
    val w = NODE_W.value; val h = NODE_H.value
    var fitted by remember { mutableStateOf(false) }
    LaunchedEffect(size, at.isEmpty()) {
        if (fitted || size == IntSize.Zero || at.isEmpty()) return@LaunchedEffect
        fitted = true
        val left = at.values.minOf { it.x }; val right = at.values.maxOf { it.x } + w
        val top = at.values.minOf { it.y }; val bottom = at.values.maxOf { it.y } + h
        zoom = minOf(size.width / ((right - left + 48) * density), size.height / ((bottom - top + 48) * density)).coerceIn(.45f, 1f)
        val f = focus?.let(at::get)
        pan = if (f != null) Offset(size.width / 2 - (f.x + w / 2) * density * zoom, size.height / 3 - f.y * density * zoom)
        else Offset(size.width / 2 - (left + right) / 2 * density * zoom, 24 * density - top * density * zoom)
    }
    Box(modifier.fillMaxSize().clipToBounds().onSizeChanged { size = it }.pointerInput(Unit) {
        detectTransformGestures { c, move, z, _ -> val next = (zoom * z).coerceIn(.15f, 1.8f); pan = c - (c - pan) * (next / zoom) + move; zoom = next }
    }.wheel { c, by, ctrl ->
        if (!ctrl) pan -= by * 64.dp.toPx()
        else { val next = (zoom * 1.1f.pow(-by.y)).coerceIn(.15f, 1.8f); pan = c - (c - pan) * (next / zoom); zoom = next }
    }) {
        Box(Modifier.graphicsLayer { transformOrigin = TransformOrigin(0f, 0f); scaleX = zoom; scaleY = zoom; translationX = pan.x; translationY = pan.y }) {
            Canvas(Modifier.size(1.dp)) {
                for ((e, wire) in edges) {
                    val a = at[e.source] ?: continue; val b = at[e.target] ?: continue
                    val route = routes[e]
                    val from = Offset((a.x + w / 2) * density, (a.y + h) * density)
                    val to = route?.last()?.let { Offset(it.x.toFloat() * density, it.y.toFloat() * density) } ?: Offset((b.x + w / 2) * density, b.y * density)
                    val bend = maxOf(28 * density, kotlin.math.abs(to.y - from.y) / 2)
                    val path = route?.let { elbowed(it, density) } ?: Path().apply { moveTo(from.x, from.y); cubicTo(from.x, from.y + bend, to.x, to.y - bend, to.x, to.y) }
                    drawPath(path, wire.color, style = Stroke(wire.width * density / 2, cap = StrokeCap.Round, pathEffect = if (wire.dashed) PathEffect.dashPathEffect(floatArrayOf(8 * density, 8 * density)) else null))
                    // The head points the way the last piece runs: to the right beside each other, else down.
                    val right = route != null && route.last().y == route[route.lastIndex - 1].y
                    fun head(back: Float, side: Float) = if (right) Offset(to.x - back * density, to.y + side * density) else Offset(to.x + side * density, to.y - back * density)
                    drawPath(Path().apply { moveTo(to.x, to.y); for (p in listOf(head(8f, -5f), head(8f, 5f))) lineTo(p.x, p.y); close() }, wire.color)
                }
            }
            for ((id, p) in at) key(id) {
                val drag by rememberUpdatedState(onMove)
                Box(
                    Modifier.wrapContentSize(androidx.compose.ui.Alignment.TopStart, unbounded = true).offset { IntOffset((p.x * density).toInt(), (p.y * density).toInt()) }.requiredSize(NODE_W, NODE_H)
                        .then(if (onMove == null) Modifier else Modifier.pointerInput(id) { detectDragGesturesAfterLongPress { c, d -> c.consume(); drag?.invoke(id, d / density) } }),
                ) { node(id) }
            }
        }
    }
}
