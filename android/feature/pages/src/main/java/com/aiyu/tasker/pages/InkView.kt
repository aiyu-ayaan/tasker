package com.aiyu.tasker.pages

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.*
import android.graphics.Canvas
import android.os.Build
import android.view.*
import android.widget.FrameLayout
import com.aiyu.tasker.engine.canvas.*
import com.aiyu.tasker.engine.canvas.Camera
import java.util.WeakHashMap
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

/** Ink and shapes on a canvas, and the way from the screen to [CanvasSurface]. A view, because a pen needs all of [MotionEvent]. */
@SuppressLint("ViewConstructor")
internal class InkView(context: Context) : FrameLayout(context) {
    var surface: CanvasSurface? = null
    var others: Others? = null
    var ink = Color.BLACK
        set(v) { if (field != v) { field = v; look(true) } }
    var accent = Color.BLUE
    /** Something was touched: what is being written ends. */
    var onBegin: () -> Unit = {}
    var onKey: (Int, KeyEvent) -> Boolean = { _, _ -> false }
    var onSpace: (Boolean) -> Unit = {}
    var activePointerIcon: PointerIcon? = null
        set(value) {
            if (field === value) return
            field = value
            pointerIcon = value
        }

    private val density = resources.displayMetrics.density
    private val base = Layer(true)
    private val live = Layer(false)
    private val painter = Painter()

    init {
        // Kept as a picture, so that it is not drawn anew with every point of a new stroke.
        base.setLayerType(LAYER_TYPE_HARDWARE, null)
        addView(base, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        addView(live, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        isFocusable = true
        isFocusableInTouchMode = true
        defaultFocusHighlightEnabled = false
    }
    fun look(all: Boolean) { if (all) base.invalidate(); live.invalidate() }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) { surface?.resize(w / density.toDouble(), h / density.toDouble()) }

    // shortcut: moving the view draws all strokes in view anew with every frame; keep them as tiles if that gets slow with many thousands.
    private inner class Layer(private val lower: Boolean) : View(context) {
        override fun onDraw(canvas: Canvas) {
            val s = surface ?: return
            val k = s.camera.k * density
            canvas.save()
            canvas.scale(k.toFloat(), k.toFloat())
            if (lower) {
                val seen = s.seen.wider(40.0)
                val all = s.doc.list.mapNotNull { (_, i) -> (i as? Drawn)?.takeIf { s.doc.boxOf(it).meets(seen) } }
                // A highlighter never covers what is written.
                for (i in all) if (i is Ink && i.tool == InkTool.Marker) painter.paint(canvas, i, ink, s.camera)
                for (i in all) if (i !is Ink || i.tool != InkTool.Marker) painter.paint(canvas, i, ink, s.camera)
            } else {
                others?.drawing?.forEach { painter.paint(canvas, it, ink, s.camera) }
                s.draws?.let { painter.paint(canvas, it, ink, s.camera) }
                painter.marks(canvas, s, ink, accent)
            }
            canvas.restore()
        }
    }

    /* ---- From the screen */

    private fun key(e: MotionEvent, i: Int) = e.deviceId * 64 + e.getPointerId(i)
    private fun by(e: MotionEvent, i: Int): By? = when (e.getToolType(i)) {
        MotionEvent.TOOL_TYPE_STYLUS -> By.Pen
        MotionEvent.TOOL_TYPE_ERASER -> By.Eraser
        MotionEvent.TOOL_TYPE_MOUSE -> By.Mouse
        PALM -> null
        else -> By.Finger
    }
    private fun press(e: MotionEvent, by: By): Press = when {
        e.buttonState and MotionEvent.BUTTON_TERTIARY != 0 -> Press.Middle
        e.buttonState and (MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_STYLUS_SECONDARY or MotionEvent.BUTTON_SECONDARY) != 0 && by != By.Finger -> Press.Side
        else -> Press.Main
    }
    /** [h]: which of the places since the last time, or -1 for the newest. */
    private fun touch(e: MotionEvent, i: Int, h: Int = -1, by: By = by(e, i) ?: By.Finger): Touch {
        fun axis(a: Int) = if (h < 0) e.getAxisValue(a, i) else e.getHistoricalAxisValue(a, i, h)
        return Touch(
            key(e, i), by, axis(MotionEvent.AXIS_X) / density.toDouble(), axis(MotionEvent.AXIS_Y) / density.toDouble(), if (h < 0) e.eventTime else e.getHistoricalEventTime(h),
            axis(MotionEvent.AXIS_PRESSURE).toDouble(), min(1.0, axis(MotionEvent.AXIS_TILT) / (PI / 3)), axis(MotionEvent.AXIS_TOUCH_MAJOR) / density.toDouble(),
            press(e, by), e.metaState and KeyEvent.META_SHIFT_ON != 0,
        )
    }

    private val predictor: MotionPredictor? = if (Build.VERSION.SDK_INT >= 34) MotionPredictor(context) else null
    /** Where the pen will be when the picture is on the screen. */
    private fun guess(e: MotionEvent): List<Touch> {
        val predictor = predictor ?: return emptyList()
        if (Build.VERSION.SDK_INT < 34 || e.pointerCount != 1 || by(e, 0) != By.Pen || !predictor.isPredictionAvailable(e.deviceId, e.source)) return emptyList()
        return runCatching {
            predictor.record(e)
            if (e.actionMasked != MotionEvent.ACTION_MOVE) return emptyList()
            val p = predictor.predict((e.eventTime + 12) * 1_000_000) ?: return emptyList()
            listOf(touch(p, 0)).also { p.recycle() }
        }.getOrDefault(emptyList())
    }

    private val hold = Runnable { surface?.hold() }
    override fun onDetachedFromWindow() {
        removeCallbacks(hold)
        surface?.space = false
        onSpace(false)
        super.onDetachedFromWindow()
    }
    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if (!hasWindowFocus) {
            surface?.space = false
            onSpace(false)
        }
    }
    override fun onResolvePointerIcon(event: MotionEvent, pointerIndex: Int): PointerIcon? =
        activePointerIcon ?: super.onResolvePointerIcon(event, pointerIndex)

    private var tap: Touch? = null
    private var began: Touch? = null

    // A canvas cannot be operated by a click; what can be done without drawing has buttons of its own.
    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        val s = surface ?: return false
        val i = e.actionIndex
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                parent?.requestDisallowInterceptTouchEvent(true)
                requestUnbufferedDispatch(e)
                if (e.actionMasked == MotionEvent.ACTION_DOWN) { requestFocus(); onBegin() }
                guess(e)
                val by = by(e, i) ?: return true
                val t = touch(e, i, by = by)
                began = if (e.pointerCount == 1) t else null
                s.down(t)
                if (by == By.Pen || by == By.Eraser) { removeCallbacks(hold); postDelayed(hold, CanvasSurface.HOLD_MS) }
            }
            MotionEvent.ACTION_MOVE -> {
                val guess = guess(e)
                for (p in 0 until e.pointerCount) {
                    // The system has found out by now what it was.
                    if (by(e, p) == null) { s.up(touch(e, p), lost = true); continue }
                    s.move(List(e.historySize) { touch(e, p, it) } + touch(e, p), guess)
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> {
                guess(e)
                val t = touch(e, i)
                s.up(t, lost = by(e, i) == null || e.flags and CANCELED != 0)
                taps(s, t)
            }
            MotionEvent.ACTION_CANCEL -> for (p in 0 until e.pointerCount) s.up(touch(e, p), lost = true)
        }
        return true
    }
    private fun taps(s: CanvasSurface, t: Touch) {
        val short = began?.let { dist(it, t) < 8 && t.t - it.t < 300 } == true
        val before = tap
        tap = t.takeIf { short }
        if (!short || before == null || t.t - before.t > 350 || dist(before, t) > 24) return
        tap = null
        if (s.tools.tool == Tool.Select || s.tools.tool == Tool.Hand || !s.mayWrite) s.twice(t)
    }

    override fun onHoverEvent(e: MotionEvent): Boolean {
        val s = surface ?: return false
        s.hover(if (e.actionMasked == MotionEvent.ACTION_HOVER_EXIT) null else touch(e, 0))
        return true
    }
    override fun onGenericMotionEvent(e: MotionEvent): Boolean {
        val s = surface ?: return false
        if (e.actionMasked != MotionEvent.ACTION_SCROLL) return super.onGenericMotionEvent(e)
        val dx = e.getAxisValue(MotionEvent.AXIS_HSCROLL).toDouble() * 60
        val dy = -e.getAxisValue(MotionEvent.AXIS_VSCROLL).toDouble() * 60
        val at = Pt(e.x / density.toDouble(), e.y / density.toDouble())
        if (e.metaState and KeyEvent.META_CTRL_ON != 0) s.zoom(s.camera.k * exp(-dy * .004), at)
        else if (e.metaState and KeyEvent.META_SHIFT_ON != 0 && dx == 0.0) s.scroll(dy, 0.0)
        else s.scroll(dx, dy)
        return true
    }
    override fun onKeyDown(code: Int, e: KeyEvent): Boolean = onKey(code, e) || super.onKeyDown(code, e)
    override fun onKeyUp(code: Int, e: KeyEvent): Boolean {
        if (code == KeyEvent.KEYCODE_SPACE) {
            surface?.space = false
            onSpace(false)
            return true
        }
        return super.onKeyUp(code, e)
    }

    private companion object {
        /** `TOOL_TYPE_PALM` and `FLAG_CANCELED`, which older versions of Android do not name. */
        const val PALM = 5
        const val CANCELED = 0x20
    }
}

/** As `paint.ts`. Everything is drawn from its own corner, as a path only knows numbers of 32 bits. */
internal class Painter {
    private class Shown(val path: Path, val x: Double, val y: Double)
    private val paths = WeakHashMap<Ink, Shown>()
    private val grains = HashMap<Int, Shader>()
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeJoin = Paint.Join.ROUND; strokeCap = Paint.Cap.ROUND }

    private fun pathOf(ink: Ink): Shown = paths.getOrPut(ink) {
        val o = ink.points[0]
        val path = Path()
        val edge = outline(ink)
        for (ring in edge.rings) {
            for (n in ring.indices step 2) {
                val x = (ring[n] - o.x).toFloat()
                val y = (ring[n + 1] - o.y).toFloat()
                if (n == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            path.close()
        }
        for (d in edge.dots) path.addCircle((d.x - o.x).toFloat(), (d.y - o.y).toFloat(), d.r.toFloat(), Path.Direction.CW)
        Shown(path, o.x, o.y)
    }

    /** The paper shows through what a pencil draws. The same speckles every time. */
    private fun grain(color: Int): Shader = grains.getOrPut(color) {
        var seed = 7L
        val dots = IntArray(64 * 64) {
            seed = seed * 48271 % 2147483647
            Color.argb((255 * (.35 + .65 * seed / 2147483647)).toInt(), Color.red(color), Color.green(color), Color.blue(color))
        }
        BitmapShader(Bitmap.createBitmap(dots, 64, 64, Bitmap.Config.ARGB_8888), Shader.TileMode.REPEAT, Shader.TileMode.REPEAT).apply { setLocalMatrix(Matrix().apply { setScale(.5f, .5f) }) }
    }

    fun paint(canvas: Canvas, i: Drawn, ink: Int, at: Camera) {
        val color = if (i.color.isEmpty()) ink else Color.parseColor(i.color)
        canvas.save()
        if (i is Ink) {
            val p = pathOf(i)
            fill.color = color
            fill.shader = if (i.tool == InkTool.Pencil) grain(color) else null
            fill.alpha = if (i.tool == InkTool.Marker) 97 else 255
            canvas.translate((p.x - at.x).toFloat(), (p.y - at.y).toFloat())
            canvas.drawPath(p.path, fill)
        } else if (i is Shape) {
            canvas.translate((i.x - at.x).toFloat(), (i.y - at.y).toFloat())
            val path = Path()
            fun go(p: List<Pt>) = p.forEachIndexed { n, q -> val x = (q.x - i.x).toFloat(); val y = (q.y - i.y).toFloat(); if (n == 0) path.moveTo(x, y) else path.lineTo(x, y) }
            go(i.corners())
            if (i.kind == ShapeKind.Arrow) i.arrowHead().let { (a, b) -> go(listOf(a, Pt(i.x2, i.y2), b)) }
            if (!i.kind.open) path.close()
            if (i.fill && !i.kind.open) { fill.shader = null; fill.color = color; fill.alpha = 46; canvas.drawPath(path, fill) }
            line.pathEffect = null
            line.color = color
            line.strokeWidth = i.size.toFloat()
            canvas.drawPath(path, line)
        }
        canvas.restore()
    }

    /** The loop, the frame around what is selected, and the eraser. */
    fun marks(canvas: Canvas, s: CanvasSurface, ink: Int, accent: Int) {
        val at = s.camera
        val k = at.k.toFloat()
        fun x(v: Double) = (v - at.x).toFloat()
        fun y(v: Double) = (v - at.y).toFloat()
        line.color = accent
        line.strokeWidth = 1.5f / k
        s.loop?.let { l ->
            line.pathEffect = DashPathEffect(floatArrayOf(6 / k, 5 / k), 0f)
            canvas.drawPath(Path().apply { l.forEachIndexed { n, p -> if (n == 0) moveTo(x(p.x), y(p.y)) else lineTo(x(p.x), y(p.y)) }; close() }, line)
        }
        line.pathEffect = null
        s.selection?.let { b ->
            canvas.drawRect(x(b.x), y(b.y), x(b.right), y(b.bottom), line)
            if (s.mayWrite) { fill.shader = null; fill.color = accent; canvas.drawCircle(x(b.right), y(b.bottom), 7 / k, fill) }
        }
        s.rubber?.let { (p, r) ->
            line.color = ink
            line.strokeWidth = 1 / k
            canvas.drawCircle(x(p.x), y(p.y), max(r, .5).toFloat(), line)
        }
    }
}
