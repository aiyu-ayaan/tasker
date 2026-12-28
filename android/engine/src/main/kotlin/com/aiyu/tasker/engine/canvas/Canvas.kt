package com.aiyu.tasker.engine.canvas

import com.aiyu.tasker.engine.net.json
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlin.math.roundToInt

/**
 * What lies on a canvas, a page that is an endless surface instead of text. Port of `src/shared/canvas.ts`. Lengths are
 * in canvas units, one of which is a dp at 100 %. An empty colour is that of the text, which follows the theme.
 */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
@JsonClassDiscriminator("t")
sealed interface CanvasItem {
    /** What lies above what. */
    val z: Double
}

/** An item with a place and a size of its own. */
sealed interface Placed : CanvasItem {
    val x: Double
    val y: Double
    val w: Double
    val h: Double
}

/** Ink and shapes: they are drawn, and lie above everything else. */
sealed interface Drawn : CanvasItem {
    val color: String
    val size: Double
}

@Serializable
enum class InkTool { @SerialName("pen") Pen, @SerialName("pencil") Pencil, @SerialName("marker") Marker }

@Serializable
enum class ShapeKind {
    @SerialName("line") Line, @SerialName("arrow") Arrow, @SerialName("rect") Rect,
    @SerialName("ellipse") Ellipse, @SerialName("triangle") Triangle, @SerialName("diamond") Diamond;

    val open: Boolean get() = this == Line || this == Arrow
}

@Serializable
enum class PaperKind { @SerialName("blank") Blank, @SerialName("dots") Dots, @SerialName("grid") Grid, @SerialName("lines") Lines }

/** [pts]: x, y and width factor one after the other, see [packPoints]; x and y in parts of a unit, [per] of them. */
@Serializable
@SerialName("ink")
class Ink(override val z: Double, val tool: InkTool, override val color: String, override val size: Double, val pts: IntArray, val per: Int = 10) : Drawn {
    val points: List<InkPoint> by lazy(LazyThreadSafetyMode.PUBLICATION) { unpackPoints(pts, per) }
    fun with(z: Double = this.z, color: String = this.color, size: Double = this.size) = Ink(z, tool, color, size, pts, per)
    fun with(points: List<InkPoint>, size: Double = this.size) = Ink(z, tool, color, size, packPoints(points), PER)
}
/** So fine that nothing of it shows at the largest zoom. */
internal const val PER = 100
fun inkOf(z: Double, tool: InkTool, color: String, size: Double, points: List<InkPoint>) = Ink(z, tool, color, size, packPoints(points), PER)

/** From one corner or end to the other. */
@Serializable
@SerialName("shape")
data class Shape(
    override val z: Double, val kind: ShapeKind, val x: Double, val y: Double, val x2: Double, val y2: Double,
    override val color: String, override val size: Double, val fill: Boolean,
) : Drawn

@Serializable
@SerialName("text")
data class Words(
    override val z: Double, override val x: Double, override val y: Double, override val w: Double, override val h: Double,
    val text: String, val color: String, val size: Double,
) : Placed

@Serializable
@SerialName("sticky")
data class Sticky(
    override val z: Double, override val x: Double, override val y: Double, override val w: Double, override val h: Double,
    val text: String, val color: String,
) : Placed

@Serializable
@SerialName("image")
data class Photo(
    override val z: Double, override val x: Double, override val y: Double, override val w: Double, override val h: Double,
    val src: String,
) : Placed {
    val id: String get() = src.removePrefix(IMAGES)
    companion object { const val IMAGES = "/api/bilder/" }
}

/** Shows a task (`$142`) or a page (`/s/<id>`). */
@Serializable
@SerialName("card")
data class Card(
    override val z: Double, override val x: Double, override val y: Double, override val w: Double, override val h: Double,
    val to: String,
) : Placed {
    val ref: Int? get() = to.removePrefix("$").toIntOrNull().takeIf { to.startsWith("$") }
    val page: String? get() = to.removePrefix("/s/").takeIf { to.startsWith("/s/") }
}

/** With the id [paperId]. A copied canvas brings its own along, so the uppermost counts and is the one to change. */
@Serializable
@SerialName("paper")
data class Paper(override val z: Double, val kind: PaperKind) : CanvasItem

/** An item as it is stored: `data` is the item as JSON; `null` removes it. */
@Serializable
class CanvasRow(val id: String, val data: String? = null)

/** Everybody who sets the paper sets the same item. */
fun paperId(noteId: String): String = "i${noteId.drop(1)}"

private val COLOR = Regex("(#[0-9a-fA-F]{6})?")
private val SRC = Regex("/api/bilder/[\\w-]{1,64}")
private val TO = Regex("\\$[1-9]\\d{0,8}|/s/[\\w-]{1,64}")
private const val FAR = 1e8
/** As much as the server takes in one stroke. */
const val MAX_POINTS = 20_000
const val MAX_WORDS = 20_000

/** What cannot be read is `null`: from a newer version, or damaged. It comes from other devices, so nothing in it is taken as given. */
fun readItem(data: String): CanvasItem? = runCatching { json.decodeFromString(CanvasItem.serializer(), data) }.getOrNull()?.takeIf { i ->
    fun place(vararg v: Double) = v.all { it >= -FAR && it <= FAR }
    fun size(v: Double) = v in 0.0..1e6
    when (i) {
        is Ink -> COLOR.matches(i.color) && size(i.size) && (i.per == 10 || i.per == 100) && i.pts.size >= 3 && i.pts.size % 3 == 0
        is Shape -> COLOR.matches(i.color) && size(i.size) && place(i.x, i.y, i.x2, i.y2)
        is Placed -> place(i.x, i.y) && size(i.w) && size(i.h) && when (i) {
            is Words -> COLOR.matches(i.color) && size(i.size)
            is Sticky -> COLOR.matches(i.color)
            is Photo -> SRC.matches(i.src)
            is Card -> TO.matches(i.to)
        }
        is Paper -> true
    }
}
fun writeItem(i: CanvasItem): String = json.encodeToString(CanvasItem.serializer(), i)

/** The words on a canvas from top to bottom, as the text of its page: for the search, links and pictures. */
fun canvasText(items: Collection<CanvasItem>): String {
    val md = StringBuilder()
    for (i in items.filterIsInstance<Placed>().sortedWith(compareBy(Placed::y).thenBy(Placed::x))) {
        val part = when (i) {
            is Words -> i.text.trim()
            is Sticky -> i.text.trim()
            is Photo -> "![](${i.src})"
            is Card -> if (i.ref != null) i.to else "[…](${i.to})"
        }
        if (part.isEmpty()) continue
        // As long as a page may be; the items themselves are all there.
        if (md.length + part.length > 189_990) break
        if (md.isNotEmpty()) md.append("\n\n")
        md.append(part)
    }
    return md.toString()
}

/* ---------------------------------------------------------------------- Ink */

interface At { val x: Double; val y: Double }
data class Pt(override val x: Double, override val y: Double) : At
/** [w]: from 0 to 1, how much of its width the ink has here. */
data class InkPoint(override val x: Double, override val y: Double, val w: Double) : At

/** Whole numbers: x and y in hundredths, after the first point as the way from the one before, and the width from 0 to 100. */
fun packPoints(points: List<InkPoint>): IntArray {
    val out = IntArray(points.size * 3)
    var px = 0
    var py = 0
    points.forEachIndexed { i, p ->
        val x = (p.x * PER).roundToInt()
        val y = (p.y * PER).roundToInt()
        out[i * 3] = x - px
        out[i * 3 + 1] = y - py
        out[i * 3 + 2] = (p.w.coerceIn(0.0, 1.0) * 100).roundToInt()
        px = x
        py = y
    }
    return out
}

fun unpackPoints(pts: IntArray, per: Int = 10): List<InkPoint> {
    var x = 0L
    var y = 0L
    return List(pts.size / 3) { i ->
        x += pts[i * 3]
        y += pts[i * 3 + 1]
        InkPoint(x.toDouble() / per, y.toDouble() / per, pts[i * 3 + 2] / 100.0)
    }
}
