package com.aiyu.tasker.engine.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WindowTest {
    @Test fun `Breiten, und daneben bleiben mindestens 360 fuer die Hauptsache`() {
        fun at(w: Int, h: Int, open: Boolean) = panes(w, h, open, false)
        val expected = listOf(
            Triple(360 to 800, Widths.Compact, 0), Triple(800 to 360, Widths.Compact, 0),
            Triple(600 to 960, Widths.Medium, 0), Triple(720 to 1000, Widths.Medium, 0), Triple(799 to 1000, Widths.Medium, 0),
            Triple(800 to 1280, Widths.Medium, 360), Triple(840 to 1000, Widths.Expanded, 400),
            Triple(1199 to 800, Widths.Expanded, 400), Triple(1200 to 800, Widths.Large, 440),
            Triple(1280 to 800, Widths.Large, 440),
        )
        for ((size, widths, beside) in expected) {
            val (w, h) = size
            for (open in listOf(false, true)) {
                val p = at(w, h, open)
                assertEquals("$size", widths, p.widths)
                assertEquals("$size", if (open) beside else 0, p.beside)
                assertEquals("$size", widths == Widths.Large, p.projects)
                if (p.beside > 0) assertTrue("$size", w - 80 - (if (p.projects) 300 else 0) - p.beside >= 360)
            }
        }
        assertTrue(!panes(1280, 800, true, true).projects)
    }
}
