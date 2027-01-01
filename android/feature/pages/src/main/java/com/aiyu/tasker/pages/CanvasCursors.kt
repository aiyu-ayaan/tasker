package com.aiyu.tasker.pages

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.view.PointerIcon as AndroidPointerIcon
import androidx.compose.ui.input.pointer.PointerIcon as ComposePointerIcon
import androidx.core.graphics.PathParser
import com.aiyu.tasker.engine.canvas.Tool
import com.aiyu.tasker.engine.canvas.activeTool
import kotlin.math.roundToInt

/** Which pointer cursor should be shown over the canvas surface. */
internal enum class CanvasCursorKind {
    Arrow,
    Grab,
    Grabbing,
    Crosshair,
    Text,
    Pen,
    Pencil,
    Marker,
    Eraser,
    Hidden,
    Sticky,
}

/**
 * Pure cursor resolver for the canvas surface, matching web `canvas.css` (`4c65fb84`):
 * - Active panning always shows [CanvasCursorKind.Grabbing] (overrides every tool and read-only).
 * - Read-only mode, Space-held, or [Tool.Hand] shows [CanvasCursorKind.Grab].
 * - [Tool.Eraser] hides the OS cursor ([CanvasCursorKind.Hidden]) while the live eraser ring is active,
 *   and falls back to the custom [CanvasCursorKind.Eraser] ring otherwise.
 */
internal fun resolveCanvasCursor(
    tool: Tool,
    mayWrite: Boolean,
    space: Boolean,
    panning: Boolean,
    eraserRingActive: Boolean = false,
): CanvasCursorKind {
    if (panning) return CanvasCursorKind.Grabbing
    return when (activeTool(tool, mayWrite, space)) {
        Tool.Hand -> CanvasCursorKind.Grab
        Tool.Select -> CanvasCursorKind.Arrow
        Tool.Pen -> CanvasCursorKind.Pen
        Tool.Pencil -> CanvasCursorKind.Pencil
        Tool.Marker -> CanvasCursorKind.Marker
        Tool.Eraser -> if (eraserRingActive) CanvasCursorKind.Hidden else CanvasCursorKind.Eraser
        Tool.Shape -> CanvasCursorKind.Crosshair
        Tool.Text -> CanvasCursorKind.Text
        Tool.Sticky -> CanvasCursorKind.Sticky
    }
}

internal data class CanvasCursorIcons(
    val android: AndroidPointerIcon,
    val compose: ComposePointerIcon,
)

/**
 * Builds and caches Android + Compose pointer icons per (cursor kind, dark theme, density size)
 * so hovering and tool switches allocate zero bitmaps per frame.
 */
internal object CanvasCursors {
    private const val VIEWPORT = 24f
    private const val HALO = Color.WHITE
    private const val INK = 0xFF18181B.toInt()
    private const val YELLOW = 0xFFFFD43B.toInt()
    private const val PINK = 0xFFFAA2C1.toInt()
    private const val WOOD = 0xFFFFE8CC.toInt()
    private const val STICKY_BG = 0xFFFFE08A.toInt()
    private const val STICKY_FOLD = 0xFFFCC419.toInt()

    private data class CacheKey(val kind: CanvasCursorKind, val dark: Boolean, val sizePx: Int)
    private val cache = HashMap<CacheKey, CanvasCursorIcons>()

    fun get(context: Context, kind: CanvasCursorKind, dark: Boolean, density: Float): CanvasCursorIcons {
        val sizePx = (VIEWPORT * density).roundToInt().coerceIn(24, 96)
        val key = CacheKey(kind, dark, sizePx)
        return synchronized(cache) {
            cache.getOrPut(key) { build(context.applicationContext, kind, sizePx) }
        }
    }

    private fun build(context: Context, kind: CanvasCursorKind, sizePx: Int): CanvasCursorIcons = when (kind) {
        CanvasCursorKind.Arrow -> system(context, AndroidPointerIcon.TYPE_ARROW, ComposePointerIcon.Default)
        CanvasCursorKind.Grab -> system(context, AndroidPointerIcon.TYPE_GRAB)
        CanvasCursorKind.Grabbing -> system(context, AndroidPointerIcon.TYPE_GRABBING)
        CanvasCursorKind.Crosshair -> system(context, AndroidPointerIcon.TYPE_CROSSHAIR, ComposePointerIcon.Crosshair)
        CanvasCursorKind.Text -> system(context, AndroidPointerIcon.TYPE_TEXT, ComposePointerIcon.Text)
        CanvasCursorKind.Hidden -> system(context, AndroidPointerIcon.TYPE_NULL)
        CanvasCursorKind.Pen -> custom(sizePx, 3f, 21f) { c -> drawPen(c) }
        CanvasCursorKind.Pencil -> custom(sizePx, 3f, 21f) { c -> drawPencil(c) }
        CanvasCursorKind.Marker -> custom(sizePx, 2f, 21f) { c -> drawMarker(c) }
        CanvasCursorKind.Eraser -> custom(sizePx, 12f, 12f) { c -> drawEraser(c) }
        CanvasCursorKind.Sticky -> custom(sizePx, 4f, 4f) { c -> drawSticky(c) }
    }

    private fun system(context: Context, type: Int, compose: ComposePointerIcon? = null): CanvasCursorIcons {
        val icon = AndroidPointerIcon.getSystemIcon(context, type)
        return CanvasCursorIcons(icon, compose ?: ComposePointerIcon(icon))
    }

    private fun custom(sizePx: Int, hotX: Float, hotY: Float, draw: (Canvas) -> Unit): CanvasCursorIcons {
        val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
        val scale = sizePx / VIEWPORT
        val canvas = Canvas(bitmap)
        canvas.scale(scale, scale)
        draw(canvas)
        val maxHot = (sizePx - 1).toFloat()
        val androidIcon = AndroidPointerIcon.create(
            bitmap,
            (hotX * scale).coerceIn(0f, maxHot),
            (hotY * scale).coerceIn(0f, maxHot),
        )
        return CanvasCursorIcons(androidIcon, ComposePointerIcon(androidIcon))
    }

    private fun strokePaint(color: Int, width: Float, cap: Paint.Cap = Paint.Cap.BUTT) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = color
        style = Paint.Style.STROKE
        strokeWidth = width
        strokeJoin = Paint.Join.ROUND
        strokeCap = cap
    }

    private fun fillPaint(color: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = color
        style = Paint.Style.FILL
    }

    private fun Canvas.path(d: String, fill: Int? = null, stroke: Int? = null, strokeWidth: Float = 1.6f, cap: Paint.Cap = Paint.Cap.BUTT) {
        val p = PathParser.createPathFromPathData(d)
        if (fill != null) drawPath(p, fillPaint(fill))
        if (stroke != null) drawPath(p, strokePaint(stroke, strokeWidth, cap))
    }

    /** Matches `.tool-pen` in `src/client/canvas/canvas.css` (`4c65fb84`). */
    private fun drawPen(c: Canvas) {
        val body = "M3 21l1.6-5.2L16.8 3.6a2 2 0 0 1 2.8 0l.8.8a2 2 0 0 1 0 2.8L8.2 19.4 3 21z"
        c.path(body, stroke = HALO, strokeWidth = 3.6f)
        c.path(body, fill = Color.WHITE, stroke = INK, strokeWidth = 1.7f)
        c.path("M14.6 5.8l3.6 3.6M3 21l2.8-.9-1.9-1.9z", fill = INK, stroke = INK, strokeWidth = 1.4f, cap = Paint.Cap.ROUND)
    }

    /** Matches `.tool-pencil` in `src/client/canvas/canvas.css` (`4c65fb84`). */
    private fun drawPencil(c: Canvas) {
        c.path("M3 21l1.4-5.4L16.6 3.4a1.8 1.8 0 0 1 2.6 0l1.4 1.4a1.8 1.8 0 0 1 0 2.6L8.4 19.6 3 21z", stroke = HALO, strokeWidth = 3.6f)
        c.path("M4.4 15.6L15 5l4 4L8.4 19.6z", fill = YELLOW, stroke = INK, strokeWidth = 1.6f)
        c.path("M15 5l1.6-1.6a1.8 1.8 0 0 1 2.6 0l1.4 1.4a1.8 1.8 0 0 1 0 2.6L19 9z", fill = PINK, stroke = INK, strokeWidth = 1.6f)
        c.path("M3 21l1.4-5.4 4 4z", fill = WOOD, stroke = INK, strokeWidth = 1.6f)
        c.path("M3 21l2.4-.7-1.7-1.7z", fill = INK)
    }

    /** Matches `.tool-marker` in `src/client/canvas/canvas.css` (`4c65fb84`). */
    private fun drawMarker(c: Canvas) {
        c.path("M2.5 21.5l3.2-6.2 9.8-9.8a1.8 1.8 0 0 1 2.6 0l2.4 2.4a1.8 1.8 0 0 1 0 2.6l-9.8 9.8-5.4 1.2z", stroke = HALO, strokeWidth = 3.6f)
        c.path("M5.7 15.3l9.8-9.8a1.8 1.8 0 0 1 2.6 0l2.4 2.4a1.8 1.8 0 0 1 0 2.6l-9.8 9.8z", fill = Color.WHITE, stroke = INK, strokeWidth = 1.6f)
        c.path("M2.5 21.5l3.2-6.2 5 5-5.4 1.2z", fill = YELLOW, stroke = INK, strokeWidth = 1.6f)
    }

    /** Crisp dual-stroke eraser ring, high contrast on both light and dark canvases. */
    private fun drawEraser(c: Canvas) {
        c.drawCircle(12f, 12f, 7.5f, strokePaint(HALO, 3.4f))
        c.drawCircle(12f, 12f, 7.5f, strokePaint(INK, 1.6f))
    }

    /** Matches `.tool-sticky` in `src/client/canvas/canvas.css` (`4c65fb84`). */
    private fun drawSticky(c: Canvas) {
        c.path("M4 4h16v11l-5 5H4z", stroke = HALO, strokeWidth = 3.6f)
        c.path("M4 4h16v11l-5 5H4z", fill = STICKY_BG, stroke = INK, strokeWidth = 1.6f)
        c.path("M15 20v-5h5", fill = STICKY_FOLD, stroke = INK, strokeWidth = 1.6f)
    }
}
