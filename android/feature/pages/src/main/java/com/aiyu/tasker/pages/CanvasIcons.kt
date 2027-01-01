package com.aiyu.tasker.pages

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.canvas.ShapeKind
import com.aiyu.tasker.engine.canvas.Tool

/** The icons of the web app, `src/client/canvas/icons.tsx`. */
private fun icon(path: String): ImageVector = ImageVector.Builder(defaultWidth = 22.dp, defaultHeight = 22.dp, viewportWidth = 20f, viewportHeight = 20f)
    .addPath(addPathNodes(path), stroke = SolidColor(Color.Black), strokeLineWidth = 1.5f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()

internal object CanvasIcons {
    private val select = icon("M4 3l12 6-5 1.600L8.600 16z")
    private val hand = icon("M6.9 11.8V4.8a1.1 1.1 0 0 1 2.2 0V9.5V3.3a1.1 1.1 0 0 1 2.2 0V9.5V4.5a1.1 1.1 0 0 1 2.2 0V10V7a1.1 1.1 0 0 1 2.2 0v5.5a5 5 0 0 1-5 5H9.8a4.2 4.2 0 0 1-3.4-1.7L3.8 12.1a1.1 1.1 0 0 1 1.7-1.4L6.9 12")
    private val pen = icon("M3 17l1-4L13.500 3.500a1.800 1.800 0 0 1 2.600 0l.4.4a1.800 1.800 0 0 1 0 2.600L7 16l-4 1zM12 5l3 3")
    private val pencil = icon("M7.500 2h5v10L10 17.500 7.500 12zM7.500 12h5M9.300 16h1.400M7.500 5h5")
    private val marker = icon("M7 11V7.500L13 3v8M6 11h8v3H6zM8 14v3l4-1.500V14")
    private val eraser = icon("M8.500 16.500 3.400 11.400a1.500 1.500 0 0 1 0-2.100l5.900-5.900a1.500 1.500 0 0 1 2.100 0l5.200 5.200a1.500 1.500 0 0 1 0 2.100l-5.800 5.800zM6.500 6.300l7.200 7.200M8 16.500h9")
    private val shape = icon("M4 2.500h6.500a1.500 1.500 0 0 1 1.500 1.500v6.500a1.500 1.500 0 0 1-1.500 1.500H4a1.500 1.500 0 0 1-1.500-1.500V4A1.500 1.500 0 0 1 4 2.500zM17.500 13a4.500 4.500 0 1 1-9 0 4.500 4.500 0 1 1 9 0z")
    private val text = icon("M4 6V4h12v2M10 4v12M7.500 16h5")
    private val sticky = icon("M3.500 3.500h13V12L12 16.500H3.500zM12 16.500V12h4.500")
    val image = icon("M4.500 3.500h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM8.400 8a1.400 1.400 0 1 1-2.800 0 1.400 1.400 0 1 1 2.800 0zM3 15l4.500-4 3 2.800 2.500-2 4.300 3.400")
    val ruler = icon("M2 13 13 2l5 5L7 18zM5 10l1.800 1.800M7.700 7.300l2.400 2.400M10.400 4.600l1.800 1.800")
    val magic = icon("M3 13c0-6 2-9 5-9 4 0 1 8-2 8M12 9h5.500v7.500H12zM9 12.500h1")
    val finger = icon("M8 11V4.500a1.300 1.300 0 0 1 2.600 0V9l4 .9a1.800 1.800 0 0 1 1.400 2l-.6 3.600a2 2 0 0 1-2 1.700H9.500a2.500 2.500 0 0 1-2-1L4.800 12.500c-.7-1 .6-2.200 1.600-1.400z")
    val paper = icon("M4.500 3h11A1.500 1.500 0 0 1 17 4.500v11a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 3 15.500v-11A1.500 1.500 0 0 1 4.500 3zM3 7.700h14M3 12.300h14M7.700 3v14M12.300 3v14")
    val bar = icon("M4.500 3h11A1.500 1.500 0 0 1 17 4.500v11a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 3 15.500v-11A1.500 1.500 0 0 1 4.500 3zM7.500 3v14M5.200 6.500v.01M5.200 10v.01M5.200 13.500v.01")
    val close = icon("M5 5l10 10M15 5 5 15")
    val undo = icon("M7.500 4 3.500 8l4 4M4 8h7.500a4.500 4.500 0 0 1 0 9H8")
    val redo = icon("M12.500 4l4 4-4 4M16 8H8.500a4.500 4.500 0 0 0 0 9H12")
    val copy = icon("M9 7h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM13 4.500V4a1.500 1.500 0 0 0-1.500-1.500H4.500A2 2 0 0 0 2.500 4.500v7A1.500 1.500 0 0 0 4 13h.5")
    val front = icon("M10 16V7M6.500 10.500 10 7l3.500 3.500M4 3.500h12")
    val back = icon("M10 4v9M6.500 9.500 10 13l3.500-3.500M4 16.500h12")
    val trash = icon("M3.500 5.500h13M8 5.500V3.500h4v2M5 5.500l.8 11h8.400l.8-11M8.500 9v4.500M11.500 9v4.500")
    val all = icon("M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4")
    val lock = icon("M6.3 9h7.4a1.8 1.8 0 0 1 1.8 1.8v4.4a1.8 1.8 0 0 1-1.8 1.8H6.3a1.8 1.8 0 0 1-1.8-1.8v-4.4A1.8 1.8 0 0 1 6.3 9zM7 9V6.5a3 3 0 0 1 6 0V9")
    val unlock = icon("M6.3 9h7.4a1.8 1.8 0 0 1 1.8 1.8v4.4a1.8 1.8 0 0 1-1.8 1.8H6.3a1.8 1.8 0 0 1-1.8-1.8v-4.4A1.8 1.8 0 0 1 6.3 9zM7 9V6.5a3 3 0 0 1 5.7-1.2")
    val card = icon("M4.500 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM5.500 10l1.300 1.300L9 8.800M11 10h4")
    val plus = icon("M10 4v12M4 10h12")
    val more = icon("M4.500 10h.01M10 10h.01M15.500 10h.01")
    val fold = icon("M5 7.500l5 5 5-5")
    val minus = icon("M4 10h12")
    val pointer = icon("M1 1l13 5-5.500 2.500L6 14z")

    fun of(t: Tool): ImageVector = when (t) {
        Tool.Select -> select; Tool.Hand -> hand; Tool.Pen -> pen; Tool.Pencil -> pencil; Tool.Marker -> marker
        Tool.Eraser -> eraser; Tool.Shape -> shape; Tool.Text -> text; Tool.Sticky -> sticky
    }
    private val shapes = mapOf(
        ShapeKind.Line to icon("M4 16 16 4"), ShapeKind.Arrow to icon("M4 16 16 4M9 4h7v7"), ShapeKind.Rect to icon("M3 5h14v10H3z"),
        ShapeKind.Ellipse to icon("M17 10a7 5.500 0 1 1-14 0 7 5.500 0 1 1 14 0z"), ShapeKind.Triangle to icon("M10 4l7 12H3z"), ShapeKind.Diamond to icon("M10 3l7 7-7 7-7-7z"),
    )
    fun of(k: ShapeKind): ImageVector = shapes.getValue(k)
}
