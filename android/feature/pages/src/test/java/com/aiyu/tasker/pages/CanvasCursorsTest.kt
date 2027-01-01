package com.aiyu.tasker.pages

import com.aiyu.tasker.engine.canvas.Tool
import org.junit.Assert.assertEquals
import org.junit.Test

class CanvasCursorsTest {
    @Test fun editableToolsMapToExpectedCursors() {
        val expected = mapOf(
            Tool.Select to CanvasCursorKind.Arrow,
            Tool.Hand to CanvasCursorKind.Grab,
            Tool.Pen to CanvasCursorKind.Pen,
            Tool.Pencil to CanvasCursorKind.Pencil,
            Tool.Marker to CanvasCursorKind.Marker,
            Tool.Eraser to CanvasCursorKind.Eraser,
            Tool.Shape to CanvasCursorKind.Crosshair,
            Tool.Text to CanvasCursorKind.Text,
            Tool.Sticky to CanvasCursorKind.Sticky,
        )
        for (tool in Tool.entries) {
            assertEquals("tool=$tool", expected.getValue(tool), resolveCanvasCursor(tool, mayWrite = true, space = false, panning = false))
        }
    }

    @Test fun readOnlyAlwaysResolvesToGrabUnlessPanning() {
        for (tool in Tool.entries) {
            assertEquals(
                "readOnly hover tool=$tool",
                CanvasCursorKind.Grab,
                resolveCanvasCursor(tool, mayWrite = false, space = false, panning = false, eraserRingActive = true),
            )
            assertEquals(
                "readOnly panning tool=$tool",
                CanvasCursorKind.Grabbing,
                resolveCanvasCursor(tool, mayWrite = false, space = false, panning = true, eraserRingActive = true),
            )
        }
    }

    @Test fun spaceHeldOverridesAnyToolToGrabAndGrabbing() {
        for (tool in Tool.entries) {
            assertEquals(
                "space hover tool=$tool",
                CanvasCursorKind.Grab,
                resolveCanvasCursor(tool, mayWrite = true, space = true, panning = false, eraserRingActive = true),
            )
            assertEquals(
                "space panning tool=$tool",
                CanvasCursorKind.Grabbing,
                resolveCanvasCursor(tool, mayWrite = true, space = true, panning = true, eraserRingActive = true),
            )
        }
    }

    @Test fun activePanningAlwaysOverridesToGrabbing() {
        for (tool in Tool.entries) {
            assertEquals(
                "panning tool=$tool",
                CanvasCursorKind.Grabbing,
                resolveCanvasCursor(tool, mayWrite = true, space = false, panning = true, eraserRingActive = true),
            )
        }
    }

    @Test fun eraserHidesSystemCursorOnlyWhileLiveRingIsActive() {
        assertEquals(CanvasCursorKind.Eraser, resolveCanvasCursor(Tool.Eraser, mayWrite = true, space = false, panning = false, eraserRingActive = false))
        assertEquals(CanvasCursorKind.Hidden, resolveCanvasCursor(Tool.Eraser, mayWrite = true, space = false, panning = false, eraserRingActive = true))
        // Panning still overrides hidden eraser cursor with Grabbing.
        assertEquals(CanvasCursorKind.Grabbing, resolveCanvasCursor(Tool.Eraser, mayWrite = true, space = false, panning = true, eraserRingActive = true))
    }
}
