package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.GraphPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The examples of `src/client/ui/graphElk.test.ts`, and cards in the way. */
class GraphRouteTest {
    private fun p(x: Int, y: Int) = GraphPoint(x.toDouble(), y.toDouble())

    @Test fun aStoredCourseStaysLevelAtBothEnds() {
        val route = listOf(p(0, 50), p(40, 50), p(40, 150), p(100, 150))
        assertEquals(listOf(p(0, 52), p(40, 52), p(40, 149), p(100, 149)), fitRoute(route, p(0, 52), p(100, 149)))
    }

    @Test fun aCourseFromBelowStaysUpright() {
        val route = listOf(p(50, 100), p(50, 160), p(200, 160))
        assertEquals(listOf(p(52, 100), p(52, 158), p(200, 158)), fitRoute(route, p(52, 100), p(200, 158)))
    }

    @Test fun cornersAreRounded() {
        assertEquals(listOf(Corner(p(32, 0), p(40, 0), p(40, 8))), roundedCorners(listOf(p(0, 0), p(40, 0), p(40, 100))))
    }

    private fun crosses(route: List<GraphPoint>, c: GraphPoint) = route.zipWithNext().any { (a, b) ->
        maxOf(a.x, b.x) > c.x && minOf(a.x, b.x) < c.x + 172 && maxOf(a.y, b.y) > c.y && minOf(a.y, b.y) < c.y + 92
    }

    @Test fun neighboursAreJoinedInOneStep() {
        val a = p(0, 0)
        val b = p(0, 150)
        assertEquals(listOf(p(86, 92), p(86, 121), p(86, 121), p(86, 150)), edgeRoute(a, b, listOf(a, b), 172.0, 92.0, false))
    }

    @Test fun anArrowGoesRoundACardInItsWay() {
        for (horizontal in listOf(false, true)) {
            fun at(i: Int) = if (horizontal) p(i * 250, 0) else p(0, i * 150)
            val cards = listOf(at(0), at(1), at(2))
            val route = edgeRoute(cards[0], cards[2], cards, 172.0, 92.0, horizontal)
            assertTrue(cards.none { crosses(route, it) })
            assertTrue(route.zipWithNext().all { (a, b) -> a.x == b.x || a.y == b.y })
        }
    }

    @Test fun aStoredCourseIsDroppedWhenACardLiesOnIt() {
        val a = p(0, 0)
        val b = p(500, 200)
        val stored = listOf(p(172, 46), p(300, 46), p(300, 246), p(500, 246))
        assertEquals(stored, edgeRoute(a, b, listOf(a, b), 172.0, 92.0, true, stored))
        val between = p(250, 100)
        assertTrue(!crosses(edgeRoute(a, b, listOf(a, b, between), 172.0, 92.0, true, stored), between))
    }
}
