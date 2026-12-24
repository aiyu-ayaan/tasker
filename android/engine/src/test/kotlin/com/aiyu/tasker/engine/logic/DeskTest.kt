package com.aiyu.tasker.engine.logic

import org.junit.Assert.*
import org.junit.Test

class DeskTest {
    @Test
    fun `die Tasten mit Strg`() {
        assertEquals(Shortcut.Search, shortcut('k'))
        assertEquals(Shortcut.Search, shortcut('F'))
        assertEquals(Shortcut.View(0), shortcut('1'))
        assertEquals(Shortcut.View(6), shortcut('7'))
        assertNull(shortcut('8'))
        assertNull(shortcut('c'))
    }

    @Test
    fun `ein Menue bleibt im Fenster`() {
        assertEquals("starts where one tapped", 100, menuAt(100, 320, 1000, 8))
        assertEquals("ends where one tapped", 580, menuAt(900, 320, 1000, 8))
        assertEquals("fits neither way: stays at the edge", 8, menuAt(300, 500, 600, 8))
        assertEquals("larger than the area", 8, menuAt(300, 700, 600, 8))
    }
}
