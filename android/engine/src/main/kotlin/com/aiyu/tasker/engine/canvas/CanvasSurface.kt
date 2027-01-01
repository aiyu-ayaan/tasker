package com.aiyu.tasker.engine.canvas

import com.aiyu.tasker.engine.net.json
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlin.math.*

/**
 * Everything between the pen and the canvas: which contact counts, what it does, and how the canvas is seen. Port of
 * `src/client/canvas/surface.ts`. Knows nothing of Android, so that all of it can be tested; lengths are in dp.
 */

@Serializable
enum class Tool {
    @SerialName("select") Select, @SerialName("hand") Hand, @SerialName("pen") Pen, @SerialName("pencil") Pencil, @SerialName("marker") Marker,
    @SerialName("eraser") Eraser, @SerialName("shape") Shape, @SerialName("text") Text, @SerialName("sticky") Sticky;

    val ink: InkTool? get() = when (this) { Pen -> InkTool.Pen; Pencil -> InkTool.Pencil; Marker -> InkTool.Marker; else -> null }
}

/** Where the tools stand. */
@Serializable
enum class BarPlace { @SerialName("left") Left, @SerialName("right") Right, @SerialName("bottom") Bottom }

@Serializable
data class Style(val color: String = "", val size: Double)

@Serializable
data class CanvasTools(
    val tool: Tool = Tool.Pen,
    val pen: Style = Style(size = 3.0),
    val pencil: Style = Style(size = 4.0),
    val marker: Style = Style("#ffd43b", 18.0),
    val shape: Style = Style(size = 3.0),
    /** The eraser takes only what it touches, not whole strokes. */
    val part: Boolean = false,
    val rubber: Double = 16.0,
    val kind: ShapeKind = ShapeKind.Rect,
    val fill: Boolean = false,
    val sticky: String = "#ffe08a",
    val inkToShape: Boolean = false,
    /** `null`: until a pen is used for the first time a finger draws, from then on it moves the view. */
    val touchDraws: Boolean? = null,
    val penSeen: Boolean = false,
    /** At the lower edge the hand that writes lies on them. */
    val bar: BarPlace = BarPlace.Left,
) {
    val fingerDraws: Boolean get() = touchDraws ?: !penSeen
    fun style(t: Tool): Style? = when (t) { Tool.Pen -> pen; Tool.Pencil -> pencil; Tool.Marker -> marker; Tool.Shape -> shape; else -> null }
    fun with(t: Tool, s: Style): CanvasTools = when (t) { Tool.Pen -> copy(pen = s); Tool.Pencil -> copy(pencil = s); Tool.Marker -> copy(marker = s); Tool.Shape -> copy(shape = s); else -> this }
    fun write(): String = json.encodeToString(serializer(), this)
    companion object { fun read(s: String?): CanvasTools = s?.let { runCatching { json.decodeFromString(serializer(), it) }.getOrNull() } ?: CanvasTools() }
}

/** [x], [y]: the place on the canvas in the upper left corner. */
data class Camera(val x: Double = 0.0, val y: Double = 0.0, val k: Double = 1.0)
const val MIN_ZOOM = .05
const val MAX_ZOOM = 8.0
const val RULER_HALF = 32.0

enum class By { Pen, Eraser, Finger, Mouse }
enum class Press { Main, Side, Middle, None }

/** One contact at one moment, in the window. [flat]: from 0 upright to 1 for a pen that lies. [size]: how large it is. */
class Touch(
    val id: Int, val by: By, override val x: Double, override val y: Double, val t: Long,
    val pressure: Double = .5, val flat: Double = 0.0, val size: Double = 0.0, val press: Press = Press.Main, val shift: Boolean = false,
) : At

interface SurfaceEvents {
    /** Has to be drawn again; [base]: also what is finished. */
    fun look(base: Boolean)
    fun camera(c: Camera)
    fun selected(ids: Set<String>)
    /** A new text or note here, or one that is there already. */
    fun write(at: Pt, id: String?)
    fun open(id: String)
    fun penSeen()
    /** The ring of tools opens here, in the window; null: something else has begun. */
    fun ring(at: Pt?)
    /** Where the pointer is, for the others here. */
    fun point(at: Pt?)
    /** The stroke it draws. */
    fun stroke(id: String, ink: Ink?)
    /** Panning the view has started or ended. */
    fun panning(on: Boolean) {}
}

/** Which tool is active on screen right now. */
fun activeTool(tool: Tool, mayWrite: Boolean, space: Boolean): Tool = if (!mayWrite || space) Tool.Hand else tool

class CanvasSurface(val doc: CanvasDoc, private val tell: SurfaceEvents) {
    var camera = Camera()
        private set
    var tools = CanvasTools()
    var mayWrite = false
        set(on) {
            if (field == on) return
            field = on
            if (!on && rubber != null) {
                rubber = null
                tell.look(false)
            }
        }
    var ruler: () -> Ruler? = { null }
    /** Everything moves the view, while a key is held. */
    var space = false
        set(on) {
            if (field == on) return
            field = on
            if (on && rubber != null) {
                rubber = null
                tell.look(false)
            }
        }
    var selected: Set<String> = emptySet()
        private set
    var width = 1.0
        private set
    var height = 1.0
        private set
    /** What is drawn above everything until it is finished. */
    var draws: Drawn? = null
        private set
    var loop: List<At>? = null
        private set
    /** Where the eraser is, and how large. */
    var rubber: Pair<Pt, Double>? = null
        private set

    /** What one contact does from going down to coming up. */
    private open inner class Action {
        open fun move(all: List<Contact>, guess: List<Contact>) {}
        open fun up() {}
        open fun cancel() {}
    }
    /** A [Touch] on the canvas. */
    private class Contact(override val x: Double, override val y: Double, val w: Double, val t: Long, val by: By, val shift: Boolean) : At { val pt get() = Pt(x, y) }

    private val actions = HashMap<Int, Action>()
    private val touches = LinkedHashMap<Int, At>()
    private var pen: Int? = null
    private var penAt = Long.MIN_VALUE / 2
    /** Where the pen came down, as long as it has not moved. */
    private var still: Touch? = null
    private class Pinch(val d: Double, val mid: Pt, val view: Camera)
    private var pinch: Pinch? = null
    /** What has just begun leaves the selection as it is. */
    private var keeps = false

    /* ---- Seeing */

    fun world(p: At) = Pt(p.x / camera.k + camera.x, p.y / camera.k + camera.y)
    fun window(p: At) = Pt((p.x - camera.x) * camera.k, (p.y - camera.y) * camera.k)
    val middle: Pt get() = world(Pt(width / 2, height / 2))
    val seen: Box get() = Box(camera.x, camera.y, width / camera.k, height / camera.k)
    fun resize(w: Double, h: Double) { width = max(1.0, w); height = max(1.0, h); tell.look(true) }

    fun see(c: Camera) {
        camera = c.copy(k = c.k.coerceIn(MIN_ZOOM, MAX_ZOOM))
        tell.camera(camera)
        tell.look(true)
    }
    /** What lies under [at] (in the window) stays there. */
    fun zoom(k: Double, at: At = Pt(width / 2, height / 2)) {
        val w = world(at)
        val to = k.coerceIn(MIN_ZOOM, MAX_ZOOM)
        see(Camera(w.x - at.x / to, w.y - at.y / to, to))
    }
    fun scroll(dx: Double, dy: Double) = see(camera.copy(x = camera.x + dx / camera.k, y = camera.y + dy / camera.k))
    /** Brings a place into the middle. */
    fun goTo(p: At) = see(camera.copy(x = p.x - width / 2 / camera.k, y = p.y - height / 2 / camera.k))
    fun showAll() {
        val all = doc.list.filter { it.second !is Paper }.map { doc.boxOf(it.second) }
        if (all.isEmpty()) return see(Camera(-width / 2, -height / 2))
        val b = boxOfAll(all)
        // Nothing lies below the tools.
        val side = if (tools.bar == BarPlace.Bottom) 40.0 else min(260.0, width / 2)
        val k = minOf(1.0, (width - side) / max(1.0, b.w), (height - 160) / max(1.0, b.h)).coerceAtLeast(MIN_ZOOM)
        see(Camera(b.x + b.w / 2 - width / 2 / k, b.y + b.h / 2 - height / 2 / k, k))
    }

    /* ---- Selecting */

    fun select(ids: Collection<String>) {
        selected = ids.toSet()
        tell.selected(selected)
        tell.look(false)
    }
    val selection: Box? get() {
        if (selected.isEmpty()) return null
        val boxes = doc.list.filter { it.first in selected }.map { doc.boxOf(it.second) }
        return if (boxes.isEmpty()) null else boxOfAll(boxes).wider(6 / camera.k)
    }
    private fun find(p: At, by: Double): String? {
        // Ink lies above everything else, so it is found first.
        for (drawn in listOf(true, false)) doc.list.lastOrNull { (_, i) -> i is Drawn == drawn && hits(i, p, by, doc.boxOf(i)) }?.let { return it.first }
        return null
    }
    /** Tapped twice. */
    fun twice(at: At) {
        val p = world(at)
        val id = find(p, 6 / camera.k) ?: return
        when (doc.items[id]) {
            is Words, is Sticky -> if (mayWrite) tell.write(p, id)
            is Card -> tell.open(id)
            else -> {}
        }
    }

    /* ---- Which contact */

    private fun contact(e: Touch): Contact {
        val p = world(e)
        val w = when {
            e.by != By.Pen -> .5
            // A pencil held flat draws with its side.
            tools.tool == Tool.Pencil -> min(1.0, e.pressure * .7 + e.flat * .6)
            else -> if (e.pressure > 0) min(1.0, e.pressure) else .5
        }
        return Contact(p.x, p.y, w, e.t, e.by, e.shift)
    }

    /** Everything a finger or a palm has begun is taken back. */
    private fun dropTouches() {
        for (id in touches.keys) actions.remove(id)?.cancel()
        touches.clear()
        pinch = null
    }
    /** A finger at this time is the hand that holds the pen. */
    fun palm(t: Long): Boolean = pen != null || t - penAt < PALM_MS
    private fun isPen(e: Touch) = e.by == By.Pen || e.by == By.Eraser

    fun down(e: Touch) {
        if (e.by == By.Finger) {
            // A hand that rests while the pen writes: nothing it does counts, and nothing in the moment after.
            if (palm(e.t) || (e.size > PALM_SIZE && tools.penSeen)) return
            touches[e.id] = e
            if (touches.size == 2) {
                for (id in touches.keys) actions.remove(id)?.cancel()
                val (a, b) = touches.values.toList()
                pinch = Pinch(max(1.0, dist(a, b)), Pt((a.x + b.x) / 2, (a.y + b.y) / 2), camera)
            }
            if (touches.size > 1) return
        } else if (actions.isNotEmpty() && (!isPen(e) || pen != null)) return
        if (isPen(e)) {
            // A pen counts more than a finger that is already there.
            dropTouches()
            pen = e.id
            penAt = e.t
            still = e
            if (!tools.penSeen) tell.penSeen()
        }
        tell.ring(null)
        if (e.by == By.Mouse && e.press == Press.Side && mayWrite) return tell.ring(Pt(e.x, e.y))
        keeps = false
        actions[e.id] = starts(e)
        // What the button of the pen had selected stays only until something else is begun.
        if (!keeps && selected.isNotEmpty()) select(emptySet())
        tell.look(false)
    }

    /** Called [HOLD_MS] after a pen came down. Held still until now, what it has begun is taken back and the ring of tools opens. */
    fun hold() {
        val at = still ?: return
        if (!mayWrite) return
        still = null
        actions.put(at.id, Action())?.cancel()
        tell.ring(Pt(at.x, at.y))
        tell.look(false)
    }

    private fun starts(e: Touch): Action {
        if (e.press == Press.Middle || space || (e.by == By.Finger && !tools.fingerDraws) || tools.tool == Tool.Hand || !mayWrite) return pans(e)
        val c = contact(e)
        // The other end of the pen, and the button at its side.
        if (e.by == By.Eraser) return erases(c)
        if (e.by == By.Pen && e.press == Press.Side) return selects(c)
        if (e.press != Press.Main) return Action()
        return when (tools.tool) {
            Tool.Eraser -> erases(c)
            Tool.Select -> selects(c)
            Tool.Shape -> shapes(c)
            Tool.Text, Tool.Sticky -> writes(c)
            else -> inks(c, tools.tool)
        }
    }

    /** [all]: every place since the last time, of one contact. [guess]: where it will be when this is on the screen. */
    fun move(all: List<Touch>, guess: List<Touch> = emptyList()) {
        val e = all.lastOrNull() ?: return
        if (e.id in touches) touches[e.id] = e
        val p = pinch
        if (p != null && e.by == By.Finger) {
            if (touches.size < 2 || e.id !in touches) return
            val (a, b) = touches.values.toList()
            val k = (p.view.k * dist(a, b) / p.d).coerceIn(MIN_ZOOM, MAX_ZOOM)
            return see(Camera(p.mid.x / p.view.k + p.view.x - (a.x + b.x) / 2 / k, p.mid.y / p.view.k + p.view.y - (a.y + b.y) / 2 / k, k))
        }
        val action = actions[e.id] ?: return
        if (isPen(e)) penAt = e.t
        still?.let { s -> if (s.id == e.id && all.any { dist(it, s) > TAP }) still = null }
        tell.point(world(e))
        action.move(all.map(::contact), guess.map(::contact))
    }

    /** [lost]: the system took it away. That is so when a touch was a palm; what a pen wrote stays. */
    fun up(e: Touch, lost: Boolean = false) {
        touches.remove(e.id)
        if (touches.size < 2 && pinch != null) {
            pinch = null
            // The finger that is left does not begin to draw.
            touches.clear()
        }
        if (e.id == pen) { pen = null; still = null; penAt = e.t }
        actions.remove(e.id)?.let { if (lost && e.by == By.Finger) it.cancel() else it.up() }
        if (e.by == By.Finger) tell.point(null)
        tell.look(false)
    }
    /** Takes back what is not finished: the canvas goes away. */
    fun stop() {
        actions.values.forEach { it.cancel() }
        actions.clear()
        touches.clear()
        pinch = null
        pen = null
        still = null
    }

    /** A pen or a mouse above the canvas, or gone from it. */
    fun hover(e: Touch?) {
        // The hand lies down before the pen does.
        if (e != null && isPen(e)) penAt = e.t
        val p = e?.let(::world)
        tell.point(p)
        val next = if (p != null && mayWrite && !space && (tools.tool == Tool.Eraser || e.by == By.Eraser)) p to reach else null
        if (next == null && rubber == null) return
        rubber = next
        tell.look(false)
    }

    /* ---- What it does */

    private fun pans(from: Touch): Action {
        keeps = true
        tell.panning(true)
        val view = camera
        val id = find(world(from), 4 / view.k)
        return object : Action() {
            var far = 0.0
            override fun move(all: List<Contact>, guess: List<Contact>) {
                // Back to the window, which does not move along.
                val at = window(all.last())
                far = max(far, dist(at, from))
                if (far > TAP) see(view.copy(x = view.x - (at.x - from.x) / view.k, y = view.y - (at.y - from.y) / view.k))
            }
            override fun up() {
                tell.panning(false)
                if (far > TAP) return
                // Drawing may be for the pen alone; a tap can still write.
                if (from.by == By.Finger && mayWrite && (tools.tool == Tool.Text || tools.tool == Tool.Sticky)) writes(contact(from)).up()
                else if (id != null && doc.items[id] is Card) tell.open(id)
            }
            override fun cancel() {
                tell.panning(false)
                see(view)
            }
        }
    }

    private fun inks(first: Contact, tool: Tool): Action {
        val style = tools.style(tool)!!
        val z = doc.top
        val k = camera.k
        val snap = ruler()?.along(first, RULER_HALF / k, RULER_NEAR / k)
        val points = ArrayList<InkPoint>()
        val id = itemId()
        var last = first
        fun add(c: Contact, to: ArrayList<InkPoint> = points) {
            val p = snap?.invoke(c) ?: c
            var w = c.w
            if (c.by != By.Pen) {
                // Without pressure the speed makes the line alive: fast is a little thinner.
                val speed = if (c === first) 0.0 else dist(c, last) * k / max(1L, c.t - last.t)
                w = max(.4, .7 - speed * .1)
            }
            if (to.isEmpty() || dist(p, to.last()) * k >= .8) to += InkPoint(p.x, p.y, w)
        }
        // A mouse gives whole pixels, a pen much finer steps.
        val soft = (when (first.by) { By.Pen -> 1.6; By.Mouse -> 4.5; else -> 2.6 }) / k
        fun item(p: List<InkPoint>) = inkOf(z, tool.ink!!, style.color, style.size, even(p, 3 / k, soft).take(MAX_POINTS))
        add(first)
        draws = item(points)
        return object : Action() {
            override fun move(all: List<Contact>, guess: List<Contact>) {
                for (c in all) { add(c); last = c }
                // Where the pen will be when the picture is on the screen. It is not kept.
                val ahead = if (guess.isEmpty()) points else ArrayList(points).also { a -> guess.forEach { add(it, a) } }
                val ink = item(ahead)
                draws = ink
                tell.stroke(id, ink)
                tell.look(false)
            }
            override fun up() {
                draws = null
                tell.stroke(id, null)
                if (points.size > 1 && snap == null && dist(last, points.last()) > 0) points += InkPoint(last.x, last.y, points.last().w)
                val found = if (tools.inkToShape && tool != Tool.Marker) shapeOf(points) else null
                doc.edit(mapOf(id to (found?.run { Shape(z, kind, x, y, x2, y2, style.color, style.size, false) } ?: item(points))))
            }
            override fun cancel() {
                draws = null
                tell.stroke(id, null)
                tell.look(false)
            }
        }
    }

    private fun shapes(first: Contact): Action {
        val z = doc.top
        var to: Pt = first.pt
        fun make() = tools.run { Shape(z, kind, first.x, first.y, to.x, to.y, shape.color, shape.size, fill) }
        return object : Action() {
            override fun move(all: List<Contact>, guess: List<Contact>) {
                val c = all.last()
                to = c.pt
                if (c.shift) {
                    val dx = c.x - first.x
                    val dy = c.y - first.y
                    to = if (tools.kind.open) {
                        val a = (atan2(dy, dx) / (PI / 12)).roundToInt() * PI / 12
                        Pt(first.x + hypot(dx, dy) * cos(a), first.y + hypot(dx, dy) * sin(a))
                    } else {
                        val s = max(abs(dx), abs(dy))
                        Pt(first.x + if (dx < 0) -s else s, first.y + if (dy < 0) -s else s)
                    }
                }
                draws = make()
                tell.look(false)
            }
            override fun up() {
                draws = null
                if (dist(first, to) * camera.k > TAP) doc.edit(mapOf(itemId() to make()))
            }
            override fun cancel() { draws = null; tell.look(false) }
        }
    }

    private val reach: Double get() = tools.rubber / 2 / camera.k
    private fun erases(first: Contact): Action {
        val edit = LinkedHashMap<String, CanvasItem?>()
        var last: At = first
        fun go(to: Contact) {
            var touched = false
            val now = doc.items.entries.map { it.key to it.value } + edit.entries.mapNotNull { (id, i) -> if (i != null && id !in doc.items) id to i else null }
            for ((id, item) in now) {
                if (item !is Drawn || (id in edit && edit[id] == null)) continue
                if (item is Ink) {
                    val left = rub(item, last, to, reach, doc.boxOf(item)) ?: continue
                    edit[id] = null
                    if (tools.part) for (part in left) edit[itemId()] = part
                } else if (hits(item, to, reach) || hits(item, last, reach)) edit[id] = null
                else continue
                touched = true
            }
            last = to
            rubber = to.pt to reach
            if (touched) doc.preview(LinkedHashMap(edit)) else tell.look(false)
        }
        go(first)
        return object : Action() {
            override fun move(all: List<Contact>, guess: List<Contact>) = all.forEach(::go)
            override fun up() {
                rubber = null
                // Pieces that came and went again were never there.
                doc.edit(edit.filter { (id, i) -> i != null || id in doc.items })
            }
            override fun cancel() { rubber = null; doc.preview(emptyMap()) }
        }
    }

    private fun selects(first: Contact): Action {
        keeps = true
        val k = camera.k
        val near = (if (first.by == By.Finger) 14 else 7) / k
        val box = selection
        if (box != null && dist(first, Pt(box.right, box.bottom)) < near + 8 / k) return drags(first, Pt(box.x, box.y), box)
        val id = find(first, near)
        if (box != null && box.has(first) && !(first.shift && id != null)) return drags(first, null, box, id)
        if (id != null) {
            select(if (first.shift) (if (id in selected) selected - id else selected + id) else setOf(id))
            return drags(first, null, selection ?: Box(first.x, first.y, 0.0, 0.0))
        }
        val line = arrayListOf<At>(first)
        return object : Action() {
            override fun move(all: List<Contact>, guess: List<Contact>) {
                for (c in all) if (dist(c, line.last()) * k > 3) line += c
                loop = line
                tell.look(false)
            }
            override fun up() {
                loop = null
                val got = if (line.size > 3) doc.list.filter { caught(it.second, line) }.map { it.first } else emptyList()
                select(if (first.shift) selected + got else got)
            }
            override fun cancel() { loop = null; tell.look(false) }
        }
    }

    /** Moves what is selected, or with [from] makes it larger and smaller, seen from there. [tapped]: what a tap picks out of several. */
    private fun drags(first: Contact, from: Pt?, box: Box, tapped: String? = null): Action {
        val all = selected.mapNotNull { id -> doc.items[id]?.let { id to it } }
        return object : Action() {
            var edit: Edit = emptyMap()
            var far = 0.0
            override fun move(all_: List<Contact>, guess: List<Contact>) {
                val c = all_.last()
                far = max(far, dist(c, first) * camera.k)
                if (far <= TAP) return
                val k = if (from == null) 1.0 else max(.05, dist(c, from) / max(1.0, hypot(box.w, box.h)))
                edit = all.associate { (id, i) -> id to if (from != null) moved(i, 0.0, 0.0, k, from) else moved(i, c.x - first.x, c.y - first.y) }
                doc.preview(edit)
            }
            override fun up() {
                if (edit.isNotEmpty()) doc.edit(edit)
                else if (from == null && !first.shift && selected.size > 1) select(listOfNotNull(tapped))
            }
            override fun cancel() = doc.preview(emptyMap())
        }
    }

    private fun writes(first: Contact): Action = object : Action() {
        var far = 0.0
        override fun move(all: List<Contact>, guess: List<Contact>) { far = max(far, dist(all.last(), first) * camera.k) }
        override fun up() {
            if (far > 3 * TAP) return
            val id = find(first, 0.0)
            tell.write(first.pt, id?.takeIf { doc.items[it] is Words || doc.items[it] is Sticky })
        }
    }

    companion object {
        /** A pen held still this long opens the ring of tools. */
        const val HOLD_MS = 500L
        private const val PALM_MS = 500L
        /** A contact as large as this is no fingertip. */
        private const val PALM_SIZE = 70.0
        private const val TAP = 5.0
        private const val RULER_NEAR = 26.0
    }
}

/** The ring of tools around the pen: its size, and the two circles its buttons stand on. As in `surface.ts`. */
object Ring {
    const val SIZE = 148.0
    const val TOOLS = 119.0
    const val OPTIONS = 68.0
    /** The middle of the ring as near to [at] as the window allows. */
    fun at(at: Pt, width: Double, height: Double): Pt {
        fun fit(v: Double, room: Double) = if (room < 2 * SIZE) room / 2 else v.coerceIn(SIZE, room - SIZE)
        return Pt(fit(at.x, width), fit(at.y, height))
    }
    /** Smaller where the window is too low or too narrow for it. */
    fun scale(width: Double, height: Double): Double = min(1.0, min(width, height) / (2 * SIZE))
    /** The place of one of [n] buttons, seen from the middle; the first stands on top. */
    fun place(i: Int, n: Int, r: Double): Pt = (2 * PI * i / n - PI / 2).let { Pt(r * cos(it), r * sin(it)) }
}
