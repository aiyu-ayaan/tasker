package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Task
import com.aiyu.tasker.engine.model.isArchived

/** The design book: its sections are the tasks with `doc`. Numbers (§3.2) are never stored, they follow from the order. */
const val MAX_LEVEL = 3

/** A row of the outline: which section, on which level (1 to 3). */
data class LevelRow(val id: String, val level: Int)

/** `num` as in "3.2". */
data class NumberedSection(val task: Task, val level: Int, val num: String)

/** The sections of a project in reading order; deeper than 3 counts as 3. */
fun sectionRows(ws: Workspace, projectId: String): List<Pair<Task, Int>> = buildList {
    fun walk(list: List<Task>, level: Int) {
        for (t in list) {
            add(t to minOf(level, MAX_LEVEL))
            walk(ws.kids(t.id), level + 1)
        }
    }
    walk(docRoots(ws, projectId).filter { !it.isArchived() }, 1)
}

/** The numbers of the rows: 3, 3.3, 3.3.1. */
fun numbered(rows: List<LevelRow>): List<String> {
    val c = IntArray(MAX_LEVEL + 1)
    return rows.map { r ->
        c[r.level]++
        c.fill(0, r.level + 1)
        (1..r.level).joinToString(".") { c[it].toString() }
    }
}

fun numberedSections(ws: Workspace, projectId: String): List<NumberedSection> {
    val rows = sectionRows(ws, projectId)
    val nums = numbered(rows.map { (t, level) -> LevelRow(t.id, level) })
    return rows.mapIndexed { i, (t, level) -> NumberedSection(t, level, nums[i]) }
}

/** The number of a section, or `null` if it is none. */
fun sectionNumber(ws: Workspace, t: Task): String? =
    if (!ws.isDoc(t) || !ws.isActive(t)) null else numberedSections(ws, t.projectId).find { it.task.id == t.id }?.num

/** What the server checks: chapters on top, each row at most one level deeper than the one before, never beyond 3. */
fun validOutline(rows: List<LevelRow>): Boolean {
    var prev = 0
    return rows.all { r -> (r.level in 1..minOf(MAX_LEVEL, prev + 1)).also { prev = r.level } }
}

/** The outline after a move. `flattened`: so many below moved up to level 3. */
data class Moved(val rows: List<LevelRow>, val flattened: Int)

enum class IndentBlocked { TooDeep, NoSectionAbove }

/** Rebuilding the outline. Everything is pure; `null` means that it does not go. */
object DesignOutline {
    private fun at(rows: List<LevelRow>, id: String) = rows.indexOfFirst { it.id == id }

    /** The end of the subtree: the next section on the same or a higher level. */
    fun subEnd(rows: List<LevelRow>, i: Int): Int =
        (i + 1 until rows.size).find { rows[it].level <= rows[i].level } ?: rows.size

    fun parentIdx(rows: List<LevelRow>, i: Int): Int = (i - 1 downTo 0).find { rows[it].level < rows[i].level } ?: -1

    fun prevSib(rows: List<LevelRow>, i: Int): Int =
        (i - 1 downTo 0).find { rows[it].level <= rows[i].level }?.takeIf { rows[it].level == rows[i].level } ?: -1

    fun nextSib(rows: List<LevelRow>, i: Int): Int =
        subEnd(rows, i).takeIf { it < rows.size && rows[it].level == rows[i].level } ?: -1

    /** The section and everything below it. */
    fun subtreeIds(rows: List<LevelRow>, id: String): List<String> {
        val i = at(rows, id)
        return if (i < 0) emptyList() else rows.subList(i, subEnd(rows, i)).map { it.id }
    }

    private fun extract(rows: List<LevelRow>, id: String): Pair<List<LevelRow>, List<LevelRow>> {
        val i = at(rows, id)
        val end = subEnd(rows, i)
        return rows.take(i) + rows.drop(end) to rows.subList(i, end)
    }

    /** Puts a subtree in at `pos`: at most one level below the row before, never into the middle of another subtree. */
    private fun insertAt(rest: List<LevelRow>, block: List<LevelRow>, pos: Int, level: Int): Moved {
        val lv = minOf(level, if (pos == 0) 1 else rest[pos - 1].level + 1, MAX_LEVEL).coerceAtLeast(1)
        var p = pos
        while (p < rest.size && rest[p].level > lv) p++
        val d = lv - block[0].level
        return Moved(
            rest.take(p) + block.map { it.copy(level = minOf(it.level + d, MAX_LEVEL)) } + rest.drop(p),
            block.count { it.level + d > MAX_LEVEL },
        )
    }

    /** Below another section, as its last. */
    fun moveUnder(rows: List<LevelRow>, id: String, targetId: String): Moved? {
        if (targetId in subtreeIds(rows, id)) return null
        val (rest, block) = extract(rows, id)
        val t = at(rest, targetId)
        return insertAt(rest, block, subEnd(rest, t), rest[t].level + 1)
    }

    /** One level up, right behind the section it was below. */
    fun outdent(rows: List<LevelRow>, id: String): Moved? {
        val i = at(rows, id)
        val p = parentIdx(rows, i)
        if (p < 0) return null
        val (rest, block) = extract(rows, id)
        return insertAt(rest, block, subEnd(rest, at(rest, rows[p].id)), rows[i].level - 1)
    }

    /** As a chapter of its own, behind the chapter it was in. */
    fun makeChapter(rows: List<LevelRow>, id: String): Moved? {
        var top = at(rows, id)
        if (rows[top].level == 1) return null
        while (rows[top].level > 1) top = parentIdx(rows, top)
        val (rest, block) = extract(rows, id)
        return insertAt(rest, block, subEnd(rest, at(rest, rows[top].id)), 1)
    }

    /** Why it cannot be indented, or `null`. */
    fun indentBlocked(rows: List<LevelRow>, id: String): IndentBlocked? {
        val i = at(rows, id)
        return if (rows[i].level >= MAX_LEVEL) IndentBlocked.TooDeep else if (prevSib(rows, i) < 0) IndentBlocked.NoSectionAbove else null
    }

    /** Below the section above it on the same level. */
    fun indent(rows: List<LevelRow>, id: String): Moved? =
        if (indentBlocked(rows, id) != null) null else moveUnder(rows, id, rows[prevSib(rows, at(rows, id))].id)

    /** Among its siblings; at the edge on to the neighbour of the section it is below. */
    fun step(rows: List<LevelRow>, id: String, dir: Int): Moved? {
        val i = at(rows, id)
        val sib = if (dir < 0) prevSib(rows, i) else nextSib(rows, i)
        val p = parentIdx(rows, i)
        val target = when {
            sib >= 0 -> sib
            p < 0 -> -1
            else -> if (dir < 0) prevSib(rows, p) else nextSib(rows, p)
        }
        if (target < 0) return null
        val (rest, block) = extract(rows, id)
        val t = at(rest, rows[target].id)
        val pos = when {
            sib >= 0 && dir < 0 -> t
            sib < 0 && dir > 0 -> t + 1
            else -> subEnd(rest, t)
        }
        return insertAt(rest, block, pos, rows[i].level)
    }

    /** Dropped before or behind another section, on this level. */
    fun dropAt(rows: List<LevelRow>, id: String, targetId: String, after: Boolean, level: Int): Moved? {
        if (targetId in subtreeIds(rows, id)) return null
        val (rest, block) = extract(rows, id)
        return insertAt(rest, block, at(rest, targetId) + if (after) 1 else 0, level)
    }
}

/** Colours of the pillars, given out in order. */
val PILLAR_COLORS = listOf("#e6ae58", "#e57a66", "#6fa8dc", "#ae9be0", "#6cc08c")
const val MAX_PILLARS = 5
fun pillarLetter(i: Int): String = ('A' + i).toString()
fun pillarColor(i: Int): String = PILLAR_COLORS[i % PILLAR_COLORS.size]

/** Chapters the templates create. Titles and guiding questions are the app's; an empty section shows its question. */
enum class Chapter(val level: Int) {
    Vision(1), GameFeel(2), CoreLoop(1), Mechanics(1), Content(1), World(1), Ui(1), Scope(1), Unknown(1), New(1)
}

enum class Template(val chapters: List<Chapter>) {
    Gdd(listOf(Chapter.Vision, Chapter.GameFeel, Chapter.CoreLoop, Chapter.Mechanics, Chapter.Content, Chapter.World, Chapter.Ui, Chapter.Scope)),
    Pitch(listOf(Chapter.Vision, Chapter.CoreLoop, Chapter.Unknown)),
    Empty(listOf(Chapter.New)),
}

/** The chapter whose question an empty section shows: the one it is named after, else [Chapter.New]. */
fun guideQuestion(title: String, titleOf: (Chapter) -> String): Chapter =
    Chapter.entries.find { titleOf(it).equals(title.trim(), ignoreCase = true) } ?: Chapter.New
