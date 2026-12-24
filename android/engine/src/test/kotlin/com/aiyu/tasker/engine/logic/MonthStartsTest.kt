package com.aiyu.tasker.engine.logic

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test

class MonthStartsTest {
    @Test
    fun monthsWithinTheSpanAndTheirPlace() {
        val today = LocalDate.of(2026, 12, 25)
        val months = monthStarts(-4.0, 6.0, today)
        // 1 December is 24 days back, 1 February 38 ahead.
        assertEquals(listOf(LocalDate.of(2026, 12, 1), LocalDate.of(2027, 1, 1), LocalDate.of(2027, 2, 1)), months.map { it.first })
        assertEquals(listOf(-24.0 / 7, 1.0, 38.0 / 7), months.map { it.second })
    }
}
