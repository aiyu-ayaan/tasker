package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*
import java.time.LocalDate

/** A section with everything the outline and the overview show. */
data class SectionInfo(val task: Task, val level: Int, val num: String, val tasks: List<Task>) {
    val id: String get() = task.id
    val maturity: Maturity get() = task.maturity ?: Maturity.Idea
    val done: Int get() = tasks.count { it.isDone() }
    val openQuestions: Int = openQuestions(task.desc).size
}

/** The last release with all channels published, and when. */
data class Published(val release: Release, val at: String)

fun lastPublished(ws: Workspace, projectId: String): Published? = ws.releases
    .filter { it.projectId == projectId }
    .mapNotNull { r ->
        val stages = ws.releaseStages(r.id)
        if (stages.isEmpty() || stages.any { it.doneAt == null }) null else Published(r, stages.maxOf { it.doneAt!! })
    }
    .maxByOrNull { it.at }

/** Everything the design book of a project shows (`buildBook` in `src/client/design/data.ts`). */
data class Book(
    val projectId: String,
    val sections: List<SectionInfo>,
    val pillars: List<Pillar>,
    val terms: List<Term>,
    val catalogs: List<Catalog>,
    /** Tasks without a section, done ones last. */
    val orphans: List<Task>,
    val release: Published?,
) {
    val rows: List<LevelRow> get() = sections.map { LevelRow(it.id, it.level) }
}

fun buildBook(ws: Workspace, boot: Bootstrap, projectId: String): Book {
    val linked = ws.tasks.filter { it.sectionId != null && ws.isActive(it) }.groupBy { it.sectionId!! }
    return Book(
        projectId = projectId,
        sections = numberedSections(ws, projectId).map { SectionInfo(it.task, it.level, it.num, linked[it.task.id].orEmpty()) },
        pillars = boot.pillars.filter { it.projectId == projectId }.sortedBy { it.order },
        terms = boot.terms.filter { it.projectId == projectId },
        catalogs = boot.catalogs.filter { it.projectId == projectId },
        orphans = ws.tasks
            .filter { it.projectId == projectId && ws.isActive(it) && it.sectionId == null && !ws.isDoc(it) && it.parentId == null }
            .sortedWith(compareBy<Task> { it.isDone() }.thenByDescending { it.ref }),
        release = lastPublished(ws, projectId),
    )
}

enum class TocFilter { All, OpenQuestions, NotSettled, WithoutTask }

/** Settled, but without a task; chapters are only headings. */
fun missingTask(s: SectionInfo): Boolean = s.maturity == Maturity.Settled && s.tasks.isEmpty() && s.level > 1

/** What does not match is dimmed, not hidden. */
fun matchesFilter(f: TocFilter, s: SectionInfo): Boolean = when (f) {
    TocFilter.All -> true
    TocFilter.OpenQuestions -> s.openQuestions > 0
    TocFilter.NotSettled -> s.maturity == Maturity.Idea || s.maturity == Maturity.Draft
    TocFilter.WithoutTask -> missingTask(s)
}

/** `QuestionsDespiteSettled`: with [SectionInfo.openQuestions] as the count. */
enum class OverviewWarning { SettledNoTask, QuestionsDespiteSettled }

fun overviewWarning(s: SectionInfo): OverviewWarning? = when {
    missingTask(s) -> OverviewWarning.SettledNoTask
    s.maturity == Maturity.Settled && s.openQuestions > 0 -> OverviewWarning.QuestionsDespiteSettled
    else -> null
}

/** Chapters without a pillar, discarded ones left out. */
fun withoutPillar(sections: List<SectionInfo>, pillarIds: Set<String>): List<SectionInfo> =
    sections.filter { s -> s.level == 1 && s.maturity != Maturity.Discarded && s.task.pillars.none { it in pillarIds } }

enum class FirstStep { Pillars, Outline, Terms, Settle }

/** Each first step and whether it is done. */
fun firstSteps(book: Book): Map<FirstStep, Boolean> = mapOf(
    FirstStep.Pillars to book.pillars.any { it.name.isNotBlank() },
    FirstStep.Outline to book.sections.isNotEmpty(),
    FirstStep.Terms to book.terms.isNotEmpty(),
    FirstStep.Settle to book.sections.any { it.maturity == Maturity.Settled },
)

fun showFirstSteps(sections: Int): Boolean = sections < 3

/** A decision stands in the text as a quote: `> [!Decision 28.11.2026] title`, the reason below it. */
private val DECISION_RE = Regex("""^>\s?\[!(?:Decision|Entscheidung)(?:\s+([^\]]*))?\]\s*(.*)$""")
private val QUOTE_RE = Regex("""^>\s?""")

data class Decision(val date: String, val title: String, val why: String, val line: Int)

fun decisions(desc: String?): List<Decision> {
    if (desc == null || "[!" !in desc) return emptyList()
    val lines = desc.split('\n')
    val out = mutableListOf<Decision>()
    var i = 0
    while (i < lines.size) {
        val m = DECISION_RE.find(lines[i])
        if (m == null) {
            i++
            continue
        }
        val why = lines.drop(i + 1).takeWhile { it.startsWith('>') }.map { it.replace(QUOTE_RE, "") }
        out += Decision(m.groupValues[1].trim(), m.groupValues[2].trim(), why.joinToString("\n").trim(), i)
        i += why.size + 1
    }
    return out
}

private val DAY_RE = Regex("""^([0-9]{1,2})\.([0-9]{1,2})\.([0-9]{4})?""")

/** "28.11.2026" or "28.11." as a number to sort by; 0 if it cannot be read. */
fun decisionDay(date: String): Int {
    val (d, m, y) = DAY_RE.find(date.trim())?.destructured ?: return 0
    return (y.toIntOrNull() ?: 0) * 10000 + m.toInt() * 100 + d.toInt()
}

/** "28.11.": the date of a decision as it is shown. */
fun shortDay(date: String): String = DAY_RE.find(date.trim())?.let { "${it.groupValues[1]}.${it.groupValues[2]}." } ?: date

/** Today as "15.12.2026", the date of a new decision. */
fun todayStamp(d: LocalDate = LocalDate.now()): String =
    "${d.dayOfMonth.toString().padStart(2, '0')}.${d.monthValue.toString().padStart(2, '0')}.${d.year}"

enum class DiffKind { Same, Del, Ins }
data class DiffPart(val kind: DiffKind, val text: String)

/** Compares word by word, for the history. The same at both ends is cut short to "…". */
fun wordDiff(before: String, after: String, context: Int = 4): List<DiffPart> {
    val a = words(before)
    val b = words(after)
    var start = 0
    while (start < a.size && start < b.size && a[start] == b[start]) start++
    var endA = a.size
    var endB = b.size
    while (endA > start && endB > start && a[endA - 1] == b[endB - 1]) {
        endA--
        endB--
    }
    val out = mutableListOf<DiffPart>()
    fun push(kind: DiffKind, text: String) {
        if (text.isEmpty()) return
        val last = out.lastOrNull()
        if (last?.kind == kind) out[out.lastIndex] = last.copy(text = last.text + text) else out += DiffPart(kind, text)
    }
    if (start - context * 2 > 0) push(DiffKind.Same, "… ")
    push(DiffKind.Same, a.subList(maxOf(0, start - context * 2), start).joinToString(""))

    val x = a.subList(start, endA)
    val y = b.subList(start, endB)
    if (x.size.toLong() * y.size > 250_000) {
        push(DiffKind.Del, x.joinToString(""))
        push(DiffKind.Ins, y.joinToString(""))
    } else {
        // Longest common subsequence, filled from the end.
        val dp = Array(x.size + 1) { IntArray(y.size + 1) }
        for (i in x.indices.reversed()) for (j in y.indices.reversed()) {
            dp[i][j] = if (x[i] == y[j]) dp[i + 1][j + 1] + 1 else maxOf(dp[i + 1][j], dp[i][j + 1])
        }
        var i = 0
        var j = 0
        while (i < x.size || j < y.size) {
            if (i < x.size && j < y.size && x[i] == y[j]) {
                push(DiffKind.Same, x[i++])
                j++
            } else if (j == y.size || (i < x.size && dp[i + 1][j] >= dp[i][j + 1])) push(DiffKind.Del, x[i++])
            else push(DiffKind.Ins, y[j++])
        }
    }
    push(DiffKind.Same, a.subList(endA, minOf(a.size, endA + context * 2)).joinToString(""))
    if (endA + context * 2 < a.size) push(DiffKind.Same, " …")
    return out
}

/** Words and the spaces between them, each as a piece of its own. */
private fun words(s: String): List<String> = Regex("""\s+|\S+""").findAll(s).map { it.value }.toList()
