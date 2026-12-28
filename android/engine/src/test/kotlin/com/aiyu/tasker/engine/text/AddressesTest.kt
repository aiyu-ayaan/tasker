package com.aiyu.tasker.engine.text

import org.junit.Assert.assertEquals
import org.junit.Test

/** The same cases as in `links.test.ts`. */
class AddressesTest {
    private fun Span.href() = attrs["href"].toString().trim('"')
    private fun found(text: String) = addressesIn(text).map { it.href() }

    @Test fun `finds addresses, without what belongs to the sentence`() {
        assertEquals(listOf("https://a.example/x?y=1#z", "https://www.b.example"), found("See https://a.example/x?y=1#z, or www.b.example."))
        assertEquals(listOf("https://a.example/x", "https://en.example/wiki/A_(b)"), found("(https://a.example/x) and https://en.example/wiki/A_(b)"))
        assertEquals(listOf("https://a.example", "https://b.example"), found("**https://a.example** <https://b.example>"))
        assertEquals(3 to 20, addressesIn("go https://a.example!").single().let { it.from to it.to })
    }

    @Test fun `leaves alone what is none`() =
        assertEquals(emptyList<String>(), found("http:// https:// www. javascript:alert(1) me@www.b.example xhttps://a.example"))

    @Test fun `in a line, not where there is a link or code already`() {
        fun inLine(md: String) = linesOf(parseMarkdown(md)).flatMap { l -> l.addresses.map { it.href() } }
        assertEquals(listOf("https://a.example"), inLine("- see https://a.example"))
        assertEquals(emptyList<String>(), inLine("[https://a.example](https://b.example) `https://c.example`\n\n```\nhttps://d.example\n```"))
    }

    @Test fun aLineThatIsNothingButALink() {
        fun of(md: String) = linesOf(parseMarkdown(md)).first().loneLinks
        assertEquals(listOf("https://a.example/x?v=1"), of("https://a.example/x?v=1"))
        assertEquals(listOf("https://www.a.example"), of("www.a.example"))
        assertEquals(listOf("https://a.example"), of("Read this:\nhttps://a.example\nand https://c.example"))
        assertEquals(listOf("https://a.example"), of("[A page](https://a.example)"))
        for (md in listOf("see https://a.example", "[A](https://a.example) and more", "[A](https://a.example) [B](https://b.example)", "[A](/s/abc)", "`https://a.example`", "# https://a.example", "text")) assertEquals(md, emptyList<String>(), of(md))
    }
}
