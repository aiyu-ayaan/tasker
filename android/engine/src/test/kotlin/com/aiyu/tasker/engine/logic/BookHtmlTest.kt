package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BookHtmlTest {
    private fun section(id: String, num: String, desc: String, maturity: Maturity = Maturity.Idea) =
        SectionInfo(Task(id = id, projectId = "p", title = "T$id", desc = desc, maturity = maturity), num.count { it == '.' } + 1, num, emptyList())

    private fun html(vararg sections: SectionInfo, onlySettled: Boolean = false): String {
        val catalog = Catalog(id = "c", projectId = "p", name = "Cards", columns = listOf(CatalogColumn("n", "Name")), rows = listOf(CatalogRow("r", mapOf("n" to JsonPrimitive("Ace")))))
        val book = Book("p", sections.toList(), emptyList(), listOf(Term(id = "g", projectId = "p", term = "Deck", desc = "All cards")), listOf(catalog), emptyList(), null)
        return bookHtml("Game", "sub", null, book, onlySettled, PrintWords("Pillar", "Glossary", "Decision"), PrintSources(ref = { "§1 Start" }, picture = { "data:,$it" }, formula = { "data:,tex" }))
    }

    @Test fun sectionsStandInOrderWithTheirNumbersAndTheGlossaryLast() {
        val out = html(section("a", "1", "first"), section("b", "1.1", "second"))
        assertTrue(out.indexOf("§1</span>Ta") in 0 until out.indexOf("§1.1</span>Tb"))
        assertTrue(out.indexOf("§1.1") < out.indexOf("<dt>Deck</dt>"))
    }

    @Test fun onlySettledLeavesOutTheRest() {
        val out = html(section("a", "1", "draft"), section("b", "2", "done", Maturity.Settled), onlySettled = true)
        assertFalse(out.contains("Ta"))
        assertTrue(out.contains("Tb") && out.contains("Glossary"))
    }

    @Test fun whatIsWrittenNeverBecomesHtmlOrAScriptLink() {
        val out = html(section("a", "1", "<script>x</script> [go](javascript:alert(1))"))
        assertFalse(out.contains("<script>"))
        assertFalse(out.contains("javascript:"))
    }

    @Test fun catalogsPicturesReferencesAndFormulasAreShown() {
        val out = html(section("a", "1", "![[katalog:cards]]\n\n![pic](/api/bilder/x) see $7 and \$`x^2`\$\n\n- ▾ More\n  hidden"))
        for (part in listOf("<td>Ace</td>", "src=\"data:,/api/bilder/x\"", "<i>§1 Start</i>", "src=\"data:,tex\"", "More")) assertTrue(part, out.contains(part))
        assertFalse(out.contains("▾"))
    }
}
