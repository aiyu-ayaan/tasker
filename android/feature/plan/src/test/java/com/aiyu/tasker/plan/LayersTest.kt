package com.aiyu.tasker.plan

import com.aiyu.tasker.engine.logic.Edge
import org.junit.Assert.*
import org.junit.Test

class LayersTest {
    @Test
    fun whatWaitsStandsBelowAndLooseOnesComeLast() {
        val at = layers(listOf("c", "b", "a", "x", "loose"), listOf(Edge("a", "b"), Edge("b", "c"), Edge("a", "c"), Edge("a", "x"), Edge("gone", "a")))
        assertEquals(setOf("a", "b", "c", "x", "loose"), at.keys)
        assertEquals(listOf(0f, 1f, 1f, 2f, 3f), listOf("a", "b", "x", "c", "loose").map { at.getValue(it).y })
        assertEquals("no two in one place", at.size, at.values.toSet().size)
    }

    @Test
    fun aCircleEnds() = assertEquals(setOf("a", "b"), layers(listOf("a", "b"), listOf(Edge("a", "b"), Edge("b", "a"))).keys)

    @Test
    fun nothingGivesNothing() = assertTrue(layers(emptyList(), emptyList()).isEmpty())
}
