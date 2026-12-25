package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.OutlineFilter
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneId

private fun t(id: String, order: Int, change: Task.() -> Task = { this }) = Task(id, order + 1, projectId = "p", title = id, order = order.toDouble()).change()
private val p = Project("p", name = "p")
private val done = SetStatus.Done

/** The values the prototype computed for its own data, as `src/shared/prototype-parity.test.ts` checks them. */
class ParityTest {
    private val dump = Json.parseToJsonElement(File("../../src/shared/prototype-parity.json").readText()).jsonObject
    private val data = dump["data"]!!.jsonObject
    private val expect = dump["expect"]!!.jsonObject
    private fun JsonObject.s(k: String) = get(k)?.jsonPrimitive?.contentOrNull
    private fun JsonObject.n(k: String) = get(k)!!.jsonPrimitive.double
    private fun JsonObject.i(k: String) = get(k)!!.jsonPrimitive.int
    private fun JsonObject.b(k: String) = get(k)?.jsonPrimitive?.booleanOrNull ?: false
    private fun JsonObject.list(k: String) = get(k)!!.jsonArray.map { it.jsonPrimitive.content }
    private fun JsonObject.objects(k: String) = get(k)!!.jsonArray.map { it.jsonObject }
    private fun JsonObject.status() = if (s("status") == "blocked") SetStatus.Open else SetStatus.entries.first { it.name.lowercase() == s("status") }
    private fun JsonObject.text() = if (s("status") == "blocked") prependBlockNote(s("desc"), "?") else s("desc")!!

    private val ws = Workspace(
        Bootstrap(
            projects = data.objects("projects").map { Project(it.s("id")!!) },
            releases = data.objects("projects").map { Release("plan:${it.s("id")}", projectId = it.s("id")!!) },
            groups = data.objects("groups").map { Group(it.s("id")!!, projectId = it.s("project")!!, title = it.s("title")!!) },
            milestones = data.objects("milestones").map {
                Milestone(
                    it.s("id")!!, projectId = it.s("project")!!, releaseId = if (it.b("planned")) "plan:${it.s("project")}" else null,
                    status = it.status(), desc = it.text(), order = it.n("order"), qorder = it.n("qorder"), startDate = it.s("startDate"),
                    endDate = it.s("endDate"), archivedAt = it.s("archived"), deps = it.list("deps"),
                )
            },
            tasks = data.objects("tasks").map {
                Task(
                    it.s("id")!!, projectId = it.s("project")!!, parentId = it.s("parent"), milestoneId = it.s("ms"),
                    groupId = it.s("group")?.takeIf { g -> g != "doc" && !g.startsWith("k:") }, doc = it.s("group") == "doc", status = it.status(),
                    desc = it.text(), order = it.n("order"), archivedAt = it.s("archived"), tags = it.list("tags"), deps = it.list("deps"),
                )
            },
        ),
    )
    private fun segs(x: Item) = statusSegments(ws, x).map {
        when (it) {
            is Segment.Check -> if (it.done) "cl:1" else "cl:0"
            is Segment.OfTask -> "t:${it.status.name.lowercase()}"
        }
    }

    @Test fun tasks() = expect["tasks"]!!.jsonObject.forEach { (id, e) ->
        val want = e.jsonObject
        val x = ws.task(id)!!
        assertEquals(id, listOf(want.i("total"), want.i("done"), want.i("pct")), listOf(total(ws, x), doneCount(ws, x), progressPct(ws, x)))
        assertEquals(id, listOf(want.b("allDone"), want.b("blocked"), want.b("active")), listOf(allDone(ws, x), isBlocked(ws, x), ws.isActive(x)))
        assertEquals(id, want.list("tags") to want.list("segs"), effectiveTags(ws, x).tags to segs(x))
    }

    @Test fun milestones() = expect["milestones"]!!.jsonObject.forEach { (id, e) ->
        val st = e.jsonObject["stats"]!!.jsonObject
        val m = ws.milestone(id)!!
        assertEquals(id, MilestoneStats(st.i("tot"), st.i("dn"), st.i("open"), st.i("count"), st.b("done"), st.b("tasksDone")), milestoneStats(ws, m))
        assertEquals(id, e.jsonObject.i("pct") to e.jsonObject.list("segs"), milestoneProgressPct(ws, m) to segs(m))
    }

    @Test fun timeline() {
        val today = Instant.parse(data.s("today")!!).atZone(ZoneId.systemDefault()).toLocalDate()
        val got = schedule(ws, data.i("velocity"), today).list
        val want = expect.objects("schedule")
        assertEquals(want.map { it.s("id") to it.list("deps") }, got.map { it.milestone.id to it.deps.sorted() })
        got.zip(want).forEach { (x, w) ->
            assertEquals(w.n("start"), x.start, 0.01)
            assertEquals(w.n("end"), x.end, 0.01)
            assertEquals(w.n("forecastEnd"), x.forecastEnd, 0.01)
            assertEquals(w.b("late") to w.b("early"), x.late to x.early)
        }
    }
}

class LogicTest {
    @Test fun aProjectComesWithAllUnderItItselfFirst() {
        val projects = listOf(Project("child", parentId = "a"), Project("b"), Project("grandchild", parentId = "child"), Project("a"))
        assertEquals(listOf("a", "child", "grandchild"), withSubProjects(projects, "a"))
        assertEquals(listOf("b"), withSubProjects(projects, "b"))
    }

    @Test fun questionsAndBlocks() {
        assertEquals(listOf("Wie?", "Nummer", "eingerückt", ""), questions("- ? Wie?\n- Was?\n* ?Nein\n1. ? Nummer\n  - ? eingerückt\n- ?").map { it.text })
        assertFalse(hasOpenQuestion("```\n- ? nein\n```\n- ? Wie?\n  -> So."))
        val a = answerQuestion("- ? A\n  - ? B\n- ? C", 1, "weil")
        assertEquals("- ? A\n  - ? B\n    → weil\n- ? C", a)
        assertEquals("- ? A\n  - ? B\n- ? C", answerQuestion(a, 1, " "))
        assertEquals("- ? C", removeQuestion(a, 0))
        assertEquals(
            listOf(BlockNote(0, 1, 3, "Wartet auf\nden Publisher"), BlockNote(1, 4, 5, "zweiter")),
            blockNotes("Text\n!> Wartet auf\n!> den Publisher\n\n!> zweiter\nweiter"),
        )
        assertEquals("Text\n\nMehr", removeBlockNote("Text\n\n!> a\n\nMehr", 0))
    }

    @Test fun checklists() {
        assertEquals(ChecklistCount(5, 3), checklist("- [ ] a\n* [x] b\n+ [X] c\n1. [ ] d\n2) [x] e"))
        assertEquals("# T\n- [x] a\n- [x] b", toggleChecklistItem("# T\n- [ ] a\n- [x] b", 0))
        val s = "- [ ] a\n    abc\n      \n    def\n- [x] c\n1. [ ] d\n\nEnde"
        val items = convertibleItems(s)
        assertEquals(listOf("a" to "abc\n\ndef", "d" to ""), items.map { it.title to it.desc })
        assertEquals("- $5\n- [x] c\n1. $6\n\nEnde", replaceItems(s, items.mapIndexed { i, x -> x to 5 + i }))
        assertEquals(
            listOf(Triple(3, "Apply", "- [ ] x\n#### Details\nmehr"), Triple(4, "Details", "mehr"), Triple(2, "Danach", "Ende")),
            headingSections("### Apply\n- [ ] x\n#### Details\nmehr\n\n## Danach\nEnde").map { Triple(it.level, it.title, it.desc) },
        )
    }

    @Test fun plan() {
        val ws = Workspace(
            Bootstrap(
                projects = listOf(p),
                releases = listOf(Release("r", projectId = "p")),
                groups = listOf(Group("side", projectId = "p", kind = "sidequest"), Group("g", projectId = "p")),
                milestones = listOf(Milestone("m", projectId = "p", releaseId = "r", deps = listOf("need")), Milestone("need", projectId = "p", qorder = 1.0), Milestone("draft", projectId = "p")),
                tasks = listOf(
                    t("a", 0) { copy(milestoneId = "m") }, t("a1", 1) { copy(parentId = "a", status = done) }, t("d", 2) { copy(milestoneId = "draft") },
                    t("s", 3) { copy(groupId = "side") }, t("in", 4) { copy(groupId = "g", releaseId = "r") }, t("u", 5) { copy(tags = listOf("x")) },
                ),
            ),
        )
        val rows = outline(ws, listOf("p"), withFolds(ws, emptyMap()))
        assertEquals(
            listOf(
                "sec:releases:p", "r", "m", "a", "need", "empty:need", "rt:r", "in", "sec:drafts:p", "draft",
                "sec:sidequests:p", "s", "sec:ideas:p", "unsorted:p", "u", "g",
            ),
            rows.map { it.id },
        )
        assertEquals(listOf("sec:sidequests:p", "s"), chipRows(rows, setOf(CHIP_SIDE)).map { it.id })
        assertEquals(listOf("u"), outline(ws, listOf("p"), emptyMap(), OutlineFilter(tag = "x")).filterIsInstance<OutlineRow.OfTask>().map { it.id })
        assertEquals(listOf("a"), doneCandidates(ws, listOf("p")).tasks.map { it.id })
        assertEquals(ReleaseStatus.Progress, releaseStatus(ws, ws.release("r")!!))
    }

    @Test fun design() {
        val start = listOf("s1" to 1, "s2" to 1, "s3" to 1, "s31" to 2, "s32" to 2, "s33" to 2, "s331" to 3, "s34" to 2, "s4" to 1, "s41" to 2, "s42" to 2).map { LevelRow(it.first, it.second) }
        fun nums(m: Moved?, vararg ids: String) = ids.map { id -> numbered(m!!.rows)[m.rows.indexOfFirst { it.id == id }] }
        val d = DesignOutline
        assertEquals(listOf("3.3.2"), nums(d.indent(start, "s34"), "s34"))
        assertEquals(listOf("3.2.1", "3.2.2", "3.2.3"), nums(d.moveUnder(start, "s4", "s32"), "s4", "s41", "s42"))
        assertEquals(2, d.moveUnder(start, "s4", "s32")!!.flattened)
        assertEquals(listOf("2.1", "3.1"), nums(d.step(start, "s31", -1), "s31", "s32"))
        assertEquals(listOf("4.1"), nums(d.step(start, "s34", 1), "s34"))
        assertEquals(listOf("5"), nums(d.outdent(start, "s42"), "s42"))
        assertNull(d.moveUnder(start, "s3", "s33"))
    }

    @Test fun placesMoveWithTheText() {
        assertEquals(listOf(0, 1, 5, 6), listOf(0, 1, 2, 3).map { shiftOver("abc", "aXXXbc", it) })
        assertEquals(listOf(1, 1, 1, 2), listOf(1, 2, 3, 4).map { shiftOver("abbc", "ac", it) })
        assertEquals("one's own letters stay together", 3, shiftOver("abX", "abXW", 3))
        assertEquals(2, shiftOver("ab", "ab", 2))
    }

    /** The cases of `src/client/where.test.ts`. */
    @Test fun whoIsWhere() {
        val w = Where(com.aiyu.tasker.engine.store.View.Timeline, "ab-C_1", true)
        assertEquals("""{"v":"timeline","i":"ab-C_1","w":1}""", encodeWhere(w))
        assertEquals(w, decodeWhere(encodeWhere(w)))
        for (bad in listOf(null, "", "{", "[]", """{"v":"nope"}""", """{"v":{}}""")) assertNull(bad, decodeWhere(bad))
        assertNull(decodeWhere("""{"v":"plan","i":"a b"}""")!!.item)
        fun at(id: Int, item: String?) = com.aiyu.tasker.engine.live.Person(id, "p$id", "", false, null, at = encodeWhere(Where(com.aiyu.tasker.engine.store.View.Plan, item)))
        assertEquals(listOf(1 to "t1", 2 to null), presentIn(listOf(listOf(at(1, null), at(2, null)), listOf(at(1, "t1")), listOf(at(1, null)))).map { it.person.id to it.where?.item })
    }

    /** The cases of `src/shared/notes.test.ts`. */
    @Test fun headingNames() {
        assertEquals("The plan for next week", headingOf("intro\n\n## The **plan** for [next](https://x.y) week ##\n# later"))
        assertEquals("snake_case and code *kept*", headingOf("```sh\n# only a comment\n```\n# snake_case and `code` \\*kept\\*"))
        assertEquals("red soon marked", headingOf("# ![a](/api/bilder/x)\n# [red](color:red) _soon_ ==marked==(\$4)"))
        assertEquals("", headingOf("#no heading\ntext"))
        val list = listOf(Note("a", projectId = "p", desc = "# Found"), Note("b", projectId = "p", title = "b", desc = "# Other"))
        assertEquals(listOf("Found", "b"), named(list, true).map { it.title })
        assertEquals(listOf("", "b"), named(list, false).map { it.title })
    }

    /** The cases of `src/shared/notes.test.ts`. */
    @Test fun merging() {
        val base = "one\n\ntwo\n\nthree"
        assertEquals(Merged("ONE\n\ntwo\n\nthree!", false), mergeText(base, "ONE\n\ntwo\n\nthree", "one\n\ntwo\n\nthree!"))
        assertEquals(Merged("zero\n\none\n\ntwo\n\nTHREE", false), mergeText(base, "one\n\ntwo\n\nTHREE", "zero\n\n$base"))
        assertEquals("new", mergeText(base, base, "new").text)
        assertEquals("mine", mergeText(base, "mine", base).text)
        assertEquals(Merged("a dog b", true), mergeText("a cat b", "a dog b", "a cow b"))
        assertEquals(Merged("ONE\nTWO\nTHREE", false), mergeText("one\ntwo\nthree", "ONE\ntwo\nTHREE", "one\nTWO\nthree"))
        val long = "a\n\nb\n\nc\n\nd"
        assertEquals(Merged("A\n\nb\n\nnew\n\nc\n\nD", false), mergeText(long, "A\n\nb\n\nc\n\nD", "a\n\nb\n\nnew\n\nc\n\nd"))
        assertEquals(Merged("A\n\nb\n\nD", false), mergeText(long, "A\n\nb\n\nc\n\nD", "a\n\nb\n\nd"))
        assertEquals(Merged("1a\n2\nX\n4\n5b", true), mergeText("1\n2\n3\n4\n5", "1a\n2\nX\n4\n5", "1\n2\nY\n4\n5b"))
    }

    @Test fun otherText() {
        assertEquals("p1" to "t_1", deepLinkPath("WEB+TASKER://p1/t%5F1"))
        for (l in listOf("web+tasker://p1", "web+tasker://p1/..", "web+tasker://p1/%2F%2Fx", "web+tasker://p1/t1%", "https://x.example/p1/t1")) assertNull(l, deepLinkPath(l))
        assertEquals(listOf(12, 7), refsIn("See $12 and ($7), 5$ a$1 $012 $12x"))
        assertEquals(listOf("Welle", "Jubel"), termHits("Die Wellen, JUBEL. Gearsystem", listOf("Jubel", "Welle", "Gear")).map { it.term })
        assertEquals(Decision("28.11.2026", "Händler", "Darum.", 1), decisions("T\n> [!Entscheidung 28.11.2026] Händler\n> Darum.\n")[0])
        assertEquals(listOf("drei", "fünf"), wordDiff("Er hat drei Leben", "Er hat fünf Leben").filter { it.kind != DiffKind.Same }.map { it.text })
        val ws = Workspace(Bootstrap(projects = listOf(p), tasks = listOf(t("anchor", 0) { copy(status = done) }, t("b", 1) { copy(title = "Kai", desc = "am\nAnchor") })))
        assertEquals(listOf("b", "anchor"), searchWorkspace(ws, parseQuery("anchor"), "p", false).map { it.item.id })
        assertEquals("am Anchor", searchWorkspace(ws, parseQuery("anchor"), "p", false)[0].snippet)
    }

    @Test
    fun `an excerpt keeps the signs that belong to words, code and formulas`() {
        val ws = Workspace(Bootstrap())
        assertEquals("snake_case_name a_b_c 2*3 = 6", excerpt("`snake_case_name` a_b_c 2*3 = 6", ws))
        assertEquals("write test_plan and soon gone *kept*", excerpt("- [ ] write **test_plan** and _soon ~~gone~~_ \\*kept\\*", ws))
        assertEquals("\\sum_{i=1}^{n} and\na_1*b_2*c\nend", excerpt("\$`\\sum_{i=1}^{n}`\$ and\n```math\na_1*b_2*c\n```\nend", ws))
        assertEquals("Plan\ntwo lines", excerpt("# **Plan**\n**two** *lines*", ws))
    }
}

class TermFinderTest {
    @org.junit.Test fun eachTermOnceAndNotInCodeOrLinks() {
        val lines = com.aiyu.tasker.engine.text.linesOf(com.aiyu.tasker.engine.text.parseMarkdown("`Gear` [Gear](https://x) \$`Gear`\$\n\n```\nGear\n```\n\nGears and gear\n\nGear"))
        val hits = TermFinder(listOf("Gear")).page(lines)
        org.junit.Assert.assertEquals(1, hits.size)
        org.junit.Assert.assertEquals(listOf(TermHit(0, 5, "Gear")), hits.values.single())
    }
}
