package com.aiyu.tasker.engine.canvas

import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.live.LivePageState
import com.aiyu.tasker.engine.live.Person
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.text.Caret
import com.aiyu.tasker.engine.text.DocNode
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.*
import org.junit.Test
import kotlin.math.*

/** The same cases as `ink.test.ts`, `doc.test.ts` and `surface.ts` have, without a device. */
class CanvasTest {
    private fun ink(vararg p: Pair<Int, Int>, size: Double = 2.0) = inkOf(0.0, InkTool.Pen, "", size, p.map { InkPoint(it.first.toDouble(), it.second.toDouble(), 1.0) })

    /** A server in memory. */
    private class Host(override val scope: CoroutineScope) : CanvasHost {
        val stored = LinkedHashMap<String, String>()
        var away = false
        var refuse = false
        var waits: List<CanvasRow>? = null
        var said: String? = null
        val failures = ArrayList<ApiException>()
        override fun isNew(id: String) = false
        override fun locked(id: String) = false
        override suspend fun load(id: String): List<CanvasRow> { if (away) throw ApiException("away", 0); return stored.map { CanvasRow(it.key, it.value) } }
        override suspend fun send(id: String, items: List<CanvasRow>, text: String?) {
            if (away) throw ApiException("away", 0)
            if (refuse) throw ApiException("no", 403)
            for (r in items) r.data?.let { stored[r.id] = it } ?: stored.remove(r.id)
            if (text != null) said = text
        }
        override suspend fun kept(id: String, waits: Boolean) = if (waits) this.waits else null
        override fun keep(id: String, rows: List<CanvasRow>, waits: Boolean) { if (waits) this.waits = rows }
        override fun failed(e: ApiException) { failures += e }
    }
    private class Heard : SurfaceEvents {
        val written = ArrayList<String?>()
        val opened = ArrayList<String>()
        var seen: (() -> Unit)? = null
        var strokes = 0
        override fun look(base: Boolean) {}
        override fun camera(c: Camera) {}
        override fun selected(ids: Set<String>) {}
        override fun write(at: Pt, id: String?) { written += id }
        override fun open(id: String) { opened += id }
        val rings = ArrayList<Pt?>()
        override fun ring(at: Pt?) { rings += at }
        override fun penSeen() { seen?.invoke() }
        override fun point(at: Pt?) {}
        override fun stroke(id: String, ink: Ink?) { strokes++ }
        val pannings = ArrayList<Boolean>()
        override fun panning(on: Boolean) { pannings += on }
    }
    private class Board(val host: Host, val doc: CanvasDoc, val s: CanvasSurface, val heard: Heard) {
        val inks get() = doc.items.values.filterIsInstance<Ink>()
        fun touch(id: Int, by: By, x: Int, y: Int, t: Long, size: Double = 10.0, press: Press = Press.Main) = Touch(id, by, x.toDouble(), y.toDouble(), t, .5, size = size, press = press)
        fun draw(id: Int, by: By, t: Long, from: Pair<Int, Int> = 100 to 100, to: Pair<Int, Int> = 200 to 160, press: Press = Press.Main) {
            s.down(touch(id, by, from.first, from.second, t, press = press))
            for (n in 1..10) s.move(listOf(touch(id, by, from.first + (to.first - from.first) * n / 10, from.second + (to.second - from.second) * n / 10, t + n * 8, press = press)))
            s.up(touch(id, by, to.first, to.second, t + 90, press = press))
        }
    }
    private fun board(block: suspend Board.() -> Unit) = runBlocking {
        val inner = CoroutineScope(coroutineContext + Job())
        val host = Host(inner)
        val doc = CanvasDoc("nabcdefghijkl", host) {}.join()
        withTimeout(2000) { while (doc.state != CanvasDoc.State.Ready) delay(5) }
        val heard = Heard()
        val s = CanvasSurface(doc, heard).apply { mayWrite = true; resize(800.0, 600.0) }
        heard.seen = { s.tools = s.tools.copy(penSeen = true) }
        Board(host, doc, s, heard).block()
        inner.cancel()
    }

    /* ---- The ink */

    @Test fun pointsKeepHundredthsAndReadTenths() {
        val p = listOf(InkPoint(1.23, -4.56, .5), InkPoint(-7.0, 1e6, 1.0))
        assertEquals(p, unpackPoints(packPoints(p), 100))
        assertEquals(listOf(InkPoint(1.2, -4.5, .5)), unpackPoints(intArrayOf(12, -45, 50)))
        val i = readItem(writeItem(inkOf(3.0, InkTool.Marker, "#ff0000", 4.0, p))) as Ink
        assertEquals(p, i.points)
        assertEquals("""{"t":"ink","z":1,"tool":"pen","color":"","size":3,"pts":[12,-45,50]}""".let(::readItem)!!.let { (it as Ink).points }, listOf(InkPoint(1.2, -4.5, .5)))
    }

    @Test fun nothingBrokenIsRead() {
        for (bad in listOf("", "{}", """{"t":"ink","z":1,"tool":"pen","color":"red","size":3,"pts":[1,2,3]}""", """{"t":"ink","z":1,"tool":"pen","color":"","size":3,"pts":[1,2]}""",
            """{"t":"ink","z":1,"tool":"pen","color":"","size":3,"per":0,"pts":[1,2,3]}""", """{"t":"image","z":1,"x":0,"y":0,"w":1,"h":1,"src":"https://example.com/a.png"}""")) assertNull(bad, readItem(bad))
    }

    @Test fun mouseInkBecomesEven() {
        val mouse = List(180) { InkPoint(round(100 * cos(it / 29.0)), round(100 * sin(it / 29.0)), .5 + it % 3 * .1) }
        fun wobble(p: List<At>) = p.maxOf { abs(hypot(it.x, it.y) - 100) }
        val soft = even(mouse, 3.0, 4.5)
        assertTrue(wobble(mouse) > .5)
        assertTrue("${wobble(soft)}", wobble(soft) < .45)
        assertTrue(soft.subList(10, soft.size - 10).all { abs(it.w - .6) < .01 })
        val edge = outline(inkOf(0.0, InkTool.Pen, "", 6.0, soft))
        assertEquals(1 to 2, edge.rings.size to edge.dots.size)
        assertTrue(outline(ink(0 to 0, 50 to 0, 0 to 1)).rings.size > 1)
        assertEquals(1, outline(ink(5 to 5)).dots.size)
    }

    @Test fun eraserFindsTheMiddleOfAStraightStroke() {
        val long = ink(0 to 0, 5000 to 0)
        for (x in listOf(30.0, 2503.0, 4990.0)) assertEquals("at $x", 2, rub(long, Pt(x, -20.0), Pt(x, 20.0), 2.0)?.size)
        assertNull(rub(long, Pt(30.0, 20.0), Pt(60.0, 20.0), 2.0))
    }

    /* ---- Which contact counts */

    @Test fun aFingerDrawsUntilAPenIsUsedAndThenMovesTheView() = board {
        draw(1, By.Finger, 1000)
        assertEquals(1, inks.size)
        draw(2, By.Pen, 3000)
        assertEquals(2, inks.size)
        val before = s.camera
        draw(3, By.Finger, 9000)
        assertEquals(2, inks.size)
        assertEquals(before.x - 100, s.camera.x, .01)
        s.tools = s.tools.copy(touchDraws = true)
        draw(4, By.Finger, 12000)
        assertEquals(3, inks.size)
    }

    @Test fun aRestingPalmDoesNothingBeforeDuringAndAfterTheStroke() = board {
        s.tools = s.tools.copy(penSeen = true, touchDraws = true)
        val before = s.camera
        // It lies down first and has begun to draw: taken back when the pen comes.
        s.down(touch(1, By.Finger, 300, 400, 1000))
        s.move(listOf(touch(1, By.Finger, 340, 420, 1010)))
        s.down(touch(2, By.Pen, 100, 100, 1020))
        s.down(touch(3, By.Finger, 350, 450, 1030))
        s.move(listOf(touch(3, By.Finger, 380, 470, 1040)))
        s.move(listOf(touch(1, By.Finger, 380, 470, 1040)))
        s.move(listOf(touch(2, By.Pen, 180, 140, 1050)))
        s.up(touch(2, By.Pen, 180, 140, 1060))
        s.up(touch(1, By.Finger, 380, 470, 1070)); s.up(touch(3, By.Finger, 380, 470, 1070))
        draw(4, By.Finger, 1300)
        assertEquals(1, inks.size)
        assertEquals(before, s.camera)
        // A whole hand is never a finger.
        s.down(touch(5, By.Finger, 300, 300, 5000, size = 90.0)); s.move(listOf(touch(5, By.Finger, 400, 300, 5010, size = 90.0))); s.up(touch(5, By.Finger, 400, 300, 5020))
        assertEquals(1, inks.size)
        // The hand comes down while the pen is still above the glass.
        s.hover(touch(6, By.Pen, 100, 100, 9000, press = Press.None))
        draw(7, By.Finger, 9100)
        assertEquals(1, inks.size)
        assertEquals(before, s.camera)
    }

    @Test fun whatTheSystemTakesAwayAsAPalmIsGoneButInkOfAPenStays() = board {
        s.down(touch(1, By.Finger, 10, 10, 1000)); s.move(listOf(touch(1, By.Finger, 90, 90, 1010))); s.up(touch(1, By.Finger, 90, 90, 1020), lost = true)
        assertEquals(0, inks.size)
        s.down(touch(2, By.Pen, 10, 10, 2000)); s.move(listOf(touch(2, By.Pen, 90, 90, 2010))); s.up(touch(2, By.Pen, 90, 90, 2020), lost = true)
        assertEquals(1, inks.size)
    }

    @Test fun twoFingersZoomAndNoneOfThemDraws() = board {
        val middle = s.world(Pt(200.0, 100.0))
        s.down(touch(1, By.Finger, 150, 100, 1000)); s.move(listOf(touch(1, By.Finger, 152, 100, 1005)))
        s.down(touch(2, By.Finger, 248, 100, 1010))
        s.move(listOf(touch(1, By.Finger, 104, 100, 1020))); s.move(listOf(touch(2, By.Finger, 296, 100, 1020)))
        assertEquals(2.0, s.camera.k, .01)
        assertEquals(middle.x, s.world(Pt(200.0, 100.0)).x, .01)
        s.up(touch(2, By.Finger, 296, 100, 1030))
        s.move(listOf(touch(1, By.Finger, 300, 300, 1040))); s.up(touch(1, By.Finger, 300, 300, 1050))
        assertEquals(0, inks.size)
    }

    @Test fun theOtherEndErasesAndTheButtonSelects() = board {
        draw(1, By.Pen, 1000)
        draw(2, By.Pen, 2000, 100 to 90, 220 to 90, Press.Side)
        draw(2, By.Pen, 2000, 60 to 60, 100 to 100, Press.Side)
        assertEquals(1, inks.size)
        draw(3, By.Pen, 3000, 150 to 130, 151 to 131, Press.Side)
        assertEquals(doc.items.keys, s.selected)
        draw(4, By.Eraser, 4000, 200 to 100, 100 to 170)
        assertEquals(0, inks.size)
        assertEquals("the selection ends with it", emptySet<String>(), s.selected)
        doc.undo()
        assertEquals(1, inks.size)
        doc.redo()
        assertEquals(0, inks.size)
    }

    @Test fun aPenHeldStillOpensTheRingAndDrawsNothing() = board {
        s.down(touch(1, By.Pen, 300, 300, 1000))
        s.move(listOf(touch(1, By.Pen, 302, 301, 1100)))
        s.hold()
        assertEquals(listOf(null, Pt(300.0, 300.0)), heard.rings)
        s.move(listOf(touch(1, By.Pen, 400, 400, 1600)))
        s.up(touch(1, By.Pen, 400, 400, 1700))
        assertEquals(0, inks.size)
        // One that writes is left alone, also when it rests at the end, and so is one that is gone.
        s.down(touch(2, By.Pen, 300, 300, 3000))
        s.move(listOf(touch(2, By.Pen, 340, 300, 3100), touch(2, By.Pen, 300, 300, 3200)))
        s.hold()
        s.up(touch(2, By.Pen, 300, 300, 5000))
        s.hold()
        assertEquals(1, inks.size)
        assertEquals(listOf(null, Pt(300.0, 300.0), null), heard.rings)
    }

    @Test fun theRingIsForPenAndMouseOfWhoMayWrite() = board {
        draw(1, By.Mouse, 1000, press = Press.Side)
        assertEquals(listOf(null, Pt(100.0, 100.0)), heard.rings)
        s.down(touch(2, By.Finger, 300, 300, 2000)); s.hold(); s.up(touch(2, By.Finger, 300, 300, 3000))
        s.mayWrite = false
        s.down(touch(3, By.Pen, 300, 300, 4000)); s.hold(); s.up(touch(3, By.Pen, 300, 300, 5000))
        assertEquals(1, heard.rings.count { it != null })
    }

    @Test fun readOnlyModeBlocksAllEditsAndAllowsPanAndZoom() = board {
        draw(1, By.Pen, 1000, 100 to 100, 200 to 160)
        doc.edit(mapOf(
            "isticky000000" to Sticky(2.0, 300.0, 100.0, 180.0, 180.0, "Read only", "#ffe08a"),
            "icard00000000" to Card(3.0, 550.0, 100.0, 200.0, 56.0, "$42"),
        ))
        val initialItems = doc.items.keys.toSet()
        s.mayWrite = false

        // Every tool pans instead of editing, selecting, erasing, or writing.
        var t = 3000L
        val startCamera = s.camera
        for (tool in Tool.entries) {
            s.tools = s.tools.copy(tool = tool, touchDraws = true)
            draw(10, By.Finger, t, 200 to 200, 240 to 230)
            t += 500
            draw(11, By.Pen, t, 120 to 110, 180 to 150)
            t += 500
        }
        draw(12, By.Eraser, t, 100 to 100, 200 to 160)
        t += 500
        draw(13, By.Pen, t, 100 to 100, 200 to 160, Press.Side)
        assertEquals(initialItems, doc.items.keys)
        assertEquals(emptySet<String>(), s.selected)
        assertTrue(heard.written.isEmpty())
        assertTrue(heard.rings.none { it != null })
        assertNotEquals(startCamera, s.camera)

        // Double-tap does not edit sticky notes, but still opens cards.
        val stickyWin = s.window(Pt(350.0, 150.0))
        s.twice(stickyWin)
        assertTrue(heard.written.isEmpty())
        val cardWin = s.window(Pt(600.0, 120.0))
        s.twice(cardWin)
        assertEquals(listOf("icard00000000"), heard.opened)

        // Zooming and pinch-zooming continue to work smoothly.
        s.zoom(2.0)
        assertEquals(2.0, s.camera.k, .01)
        s.down(touch(20, By.Finger, 150, 100, t + 1000))
        s.down(touch(21, By.Finger, 250, 100, t + 1010))
        s.move(listOf(touch(20, By.Finger, 100, 100, t + 1020)))
        s.move(listOf(touch(21, By.Finger, 300, 100, t + 1020)))
        s.up(touch(21, By.Finger, 300, 100, t + 1030))
        s.up(touch(20, By.Finger, 100, 100, t + 1040))
        assertEquals(4.0, s.camera.k, .01)
        assertEquals(initialItems, doc.items.keys)

        // Switching back to edit mode restores drawing.
        s.mayWrite = true
        s.tools = s.tools.copy(tool = Tool.Pen)
        draw(30, By.Pen, t + 2000, 100 to 100, 200 to 160)
        assertEquals(initialItems.size + 1, doc.items.size)
    }

    @Test fun theHandOnTheToolsIsKnownAndTheRingStaysInTheWindow() = board {
        assertFalse(s.palm(1000))
        s.hover(touch(1, By.Pen, 300, 300, 1000, press = Press.None))
        assertTrue(s.palm(1300))
        assertFalse(s.palm(1600))
        s.down(touch(1, By.Pen, 300, 300, 2000))
        assertTrue(s.palm(9000))
        assertEquals(Pt(Ring.SIZE, 600 - Ring.SIZE), Ring.at(Pt(5.0, 590.0), 800.0, 600.0))
        assertEquals(Pt(100.0, 300.0), Ring.at(Pt(5.0, 300.0), 200.0, 600.0))
        assertEquals(.5, Ring.scale(860.0, 148.0), .001)
        assertEquals(1.0, Ring.scale(800.0, 600.0), .001)
        assertEquals(-100.0, Ring.place(0, 11, 100.0).y, .001)
        assertEquals(BarPlace.Left, CanvasTools.read("""{"tool":"pen"}""").bar)
        assertEquals(BarPlace.Bottom, CanvasTools.read(CanvasTools(bar = BarPlace.Bottom).write()).bar)
    }

    @Test fun shapesTextsAndCards() = board {
        s.tools = s.tools.copy(tool = Tool.Shape, kind = ShapeKind.Ellipse)
        draw(1, By.Mouse, 1000)
        assertTrue(doc.items.values.single() is Shape)
        s.tools = s.tools.copy(tool = Tool.Pen, inkToShape = true)
        s.down(touch(2, By.Pen, 300, 300, 2000))
        for (p in listOf(500 to 300, 500 to 450, 300 to 450, 300 to 305)) s.move(listOf(touch(2, By.Pen, p.first, p.second, 2010)))
        s.up(touch(2, By.Pen, 300, 305, 2050))
        s.tools = s.tools.copy(tool = Tool.Text)
        draw(3, By.Mouse, 3000, 600 to 100, 601 to 101)
        assertEquals(listOf<String?>(null), heard.written)
        doc.edit(mapOf("icard00000000" to Card(9.0, 600.0, 300.0, 260.0, 56.0, "$12")))
        s.tools = s.tools.copy(tool = Tool.Hand)
        draw(4, By.Finger, 9000, 650 to 320, 651 to 321)
        assertEquals(listOf("icard00000000"), heard.opened)
    }

    /* ---- Keeping and sending */

    @Test fun waitsWithoutAConnectionAndTakesBackWhatIsRefused() = board {
        host.away = true
        doc.edit(mapOf("isticky000000" to Sticky(1.0, 0.0, 0.0, 180.0, 180.0, "Buy \$142 boards", "#ffe08a")))
        doc.flush()
        assertTrue(doc.unsent)
        assertEquals(listOf("isticky000000"), host.waits!!.map { it.id })
        host.away = false
        doc.flush()
        assertEquals(listOf("isticky000000"), host.stored.keys.toList())
        assertEquals("Buy \$142 boards", host.said)
        assertEquals(emptyList<CanvasRow>(), host.waits)
        host.refuse = true
        doc.edit(mapOf("isticky000000" to null))
        doc.flush()
        assertEquals(1, host.failures.size)
        assertEquals(setOf("isticky000000"), doc.items.keys)
        // From somebody else.
        doc.heard(listOf(CanvasRow("isticky000000", null), CanvasRow("iink000000000", writeItem(ink(0 to 0, 9 to 9)))))
        assertEquals(setOf("iink000000000"), doc.items.keys)
    }

    /* ---- The others */

    private class Room : LivePage {
        override val id = "n"
        override val state = MutableStateFlow(LivePageState())
        var said: String? = null
        var left = false
        override fun edit(doc: DocNode, base: Int) = false
        override fun setCaret(caret: Caret?) {}
        override fun setPlace(at: String?) { said = at }
        override fun undo() {}
        override fun redo() {}
        override fun leave() { left = true }
    }

    @Test fun showsTheStrokeOfSomebodyElseUntilItIsThere() = board {
        val (a, b) = Room() to Room()
        val other = CanvasDoc("nother0000000", Host(host.scope)) {}.join()
        val writer = Others(a, other, host.scope, { "x$it" }, { null }, {})
        val reader = Others(b, doc, host.scope, { it }, { it.removePrefix("x") }, {})
        val long = inkOf(1.0, InkTool.Pen, "", 3.0, List(6000) { InkPoint(it * 3.0, 200 * sin(it / 40.0), .5) })
        writer.point(Pt(4.0, 5.0))
        writer.stroke("iabcdefghijkl", long)
        withTimeout(2000) { while (a.said == null) delay(5) }
        assertTrue("${a.said!!.length}", a.said!!.length < 2900)
        fun person(at: String?) = LivePageState(people = listOf(Person(7, "Bob", "", false, null, at = at)))
        b.state.value = person(a.said)
        withTimeout(2000) { while (reader.drawing.isEmpty()) delay(5) }
        assertEquals(Pt(4.0, 5.0), reader.placeOf(7))
        assertEquals(5999 * 3.0, reader.drawing.single().points.last().x, .01)
        b.state.value = person("x{\"p\":[1e99,2],\"i\":\"../../x\",\"s\":{\"t\":\"ink\"}}")
        withTimeout(2000) { while (reader.placeOf(7) != null) delay(5) }
        assertEquals("until it has come as a change", 1, reader.drawing.size)
        doc.heard(listOf(CanvasRow("iabcdefghijkl", writeItem(long))))
        assertEquals(0, reader.drawing.size)
        writer.leave()
        assertTrue(a.left && a.said == null)
        reader.leave()
    }

    @Test fun activeToolAndPanningEventsTrackHandReadOnlyAndSpace() = board {
        assertEquals(Tool.Pen, activeTool(Tool.Pen, mayWrite = true, space = false))
        assertEquals(Tool.Hand, activeTool(Tool.Pen, mayWrite = false, space = false))
        assertEquals(Tool.Hand, activeTool(Tool.Pen, mayWrite = true, space = true))

        // Hovering with eraser shows rubber; holding Space hides it.
        s.tools = s.tools.copy(tool = Tool.Eraser)
        s.hover(touch(1, By.Mouse, 120, 120, 1000, press = Press.None))
        assertNotNull(s.rubber)
        s.space = true
        assertNull(s.rubber)
        s.hover(touch(1, By.Mouse, 130, 120, 1010, press = Press.None))
        assertNull(s.rubber)

        // Dragging while Space is held notifies panning(true) then panning(false).
        draw(2, By.Mouse, 2000, 100 to 100, 160 to 140)
        assertEquals(listOf(true, false), heard.pannings)
        s.space = false

        // Read-only panning also notifies panning(true) then panning(false) even when cancelled.
        heard.pannings.clear()
        s.mayWrite = false
        s.down(touch(3, By.Mouse, 50, 50, 3000))
        assertEquals(listOf(true), heard.pannings)
        s.stop()
        assertEquals(listOf(true, false), heard.pannings)
    }
}
