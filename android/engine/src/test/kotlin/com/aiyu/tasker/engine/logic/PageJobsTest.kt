package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Note
import com.aiyu.tasker.engine.text.linesOf
import com.aiyu.tasker.engine.text.parseMarkdown
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull

/** The cases of `src/shared/pageJobs.test.ts`. */
class PageJobsTest {
    private fun note(id: String, parent: String? = null, title: String = "", desc: String = "x", job: String = "") =
        Note(id = id, projectId = "p", parentId = parent, title = title, desc = desc, job = job)

    @Test fun `what a page is becoming`() {
        assertNull(noticeJob("https://a.de\n\nhttps://b.de"))
        assertEquals(PageJob.Links, noticeJob("https://a.de\n\n- [B](https://b.de/x)\n- [ ] <https://c.de>"))
        assertNull(noticeJob("https://a.de\n\nhttps://b.de\n\nhttps://c.de\n\none\n\ntwo\n\nthree"))
        assertNull(noticeJob("```\nhttps://a.de\nhttps://b.de\nhttps://c.de\n```"))
        assertNull(noticeJob("- [ ] a\n- [x] b\n- [ ] c"))
        assertEquals(PageJob.Todo, noticeJob("# Week\n- [ ] a\n- [x] b\n- [x] c"))
        assertNull(noticeJob("## Action items\n"))
        assertEquals(PageJob.Meeting, noticeJob("Text\n\n## Action items\n- [ ] Call Bob"))
        assertEquals(PageJob.Meeting, noticeJob("## Aufgaben\n- Bob anrufen", listOf("Aufgaben")))
    }

    @Test fun `what stands in a page`() {
        assertEquals(
            listOf(SavedLink("https://a.de", ""), SavedLink("https://b.de/a_(b)", "B", true)),
            savedLinks("- [ ] https://a.de\n- [x] [B](https://b.de/a_(b))\n- https://c.de\n- [ ] see https://d.de"),
        )
        assertEquals(Checked(1, 2, listOf("a")), checkedOf("- [ ] a\n- [X] b\n- [ ] \n- c"))
        assertEquals(listOf("a", "b"), actionItems("- [ ] no\n## Action items:\n- [ ] a\n### Later\n- b\n- [x] c\n- [ ] $12\n## Notes\n- d"))
    }

    @Test fun changes() {
        assertEquals("# Read\n\n- [ ] <https://a.de>\n- [ ] [B](https://b.de)\n\nText https://c.de", asLinkList("# Read\n\nhttps://a.de\n\n- [B](https://b.de)\n\nText https://c.de"))
        assertEquals("- [ ] <https://a.de>\n- [x] <https://b.de>", tickLink("- [ ] <https://a.de>\n- [ ] <https://b.de>", "https://b.de"))
        assertEquals("- [ ] <https://a.de>\n  note\n- [ ] [B \\[1\\]](https://b.de)\n\nEnd", addLinks("- [ ] <https://a.de>\n  note\n\nEnd", listOf(SavedLink("https://a.de", ""), SavedLink("https://b.de", "B [1]"))))
        assertEquals("- [ ] <https://a.de>\n", addLinks("", listOf(SavedLink("https://a.de", ""))))
        assertEquals("- [ ] a\n- [ ] b", addTodos("- [ ] a\n- [ ] ", listOf("a", "b")))
        assertEquals("- [ ] a\n## Actions\n- $12\n- [ ] a", asTask("- [ ] a\n## Actions\n- [ ] a\n- [ ] a", "a", 12))
        assertEquals("Call Bob at *8", taskTitle("**Call** [Bob](person:x) at \\*8"))
    }

    @Test fun `use this again`() {
        val md = "**Date:** 5 May\nWho: Anna\n\n## Notes\n\nWe talked.\n\n- one\n- two\n\n## Action items\n\n- [x] a\n- [ ] b\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n```js\nx: 1\n```"
        assertEquals("**Date:**\nWho:\n\n## Notes\n\n-\n\n## Action items\n\n- [ ] \n\n| A | B |\n|---|---|\n|  |  |", skeleton(md))
        val empty = "**Date:**\nWho:\n\nhttps://a.de\nDone: yes"
        assertEquals(listOf("Date", "Who"), blanksOf(empty))
        assertEquals("**Date:** 5 May\nWho:\n\nhttps://a.de\nDone: yes", fillBlanks(empty, mapOf("Date" to "5 May", "Who" to " ")))
        assertEquals("## Action items\n\n- [ ]", skeleton("## Action items\n\n- $12"))
        assertEquals("Meeting 2026-12-29", titleAgain("Meeting 2026-01-02", "2026-12-29"))
        assertEquals("Meeting of 29.12.2026", titleAgain("Meeting of 02.01.2026", "2026-12-29"))
    }

    @Test fun `journal and habit`() {
        val days = listOf(note("a", "j", "2026-12-26", "- [ ] old"), note("b", "j", "2026-12-28", "- [ ] x\n- [x] y"))
        assertEquals(null to listOf("x"), journalOf(days, "j", "2026-12-29"))
        assertEquals("b", journalOf(days, "j", "2026-12-28").first?.id)
        val three = (1..3).map { note("m$it", job = "meeting") }
        assertEquals(PageJob.Meeting, habitOf(three, "p"))
        assertNull(habitOf(three.drop(1), "p"))
        assertNull(habitOf(three, "other"))
    }

    @Test fun `done entries show last, or not at all`() {
        val lines = linesOf(parseMarkdown("# T\n\n- [x] a\n- [ ] b\n  - [x] c\n- [ ] d\n\nEnd"))
        assertEquals(listOf("T", "b", "c", "d", "a", "End"), doneLast(lines, false).map { it.text }.filter { it.isNotEmpty() })
        assertEquals(listOf("T", "b", "d", "End"), doneLast(lines, true).map { it.text }.filter { it.isNotEmpty() })
    }
}
