package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.Item
import com.aiyu.tasker.engine.model.isDone

/** Lines starting with `!>` say why something is blocked. As long as there is one, the task counts as blocked. */
val BLOCK_RE = Regex("""^( *)!>(?: |(?=\s|$))""")

/** `n` counts the blocks of the text, `from` and `to` are lines (`to` exclusive); `text` is the reason. */
data class BlockNote(val n: Int, val from: Int, val to: Int, val text: String)

fun blockNotes(s: String?): List<BlockNote> {
    if (s == null || "!>" !in s) return emptyList()
    val out = mutableListOf<BlockNote>()
    val body = mutableListOf<String>()
    var last = -2
    fun close() {
        if (body.isEmpty()) return
        out += BlockNote(out.size, last + 1 - body.size, last + 1, body.joinToString("\n").trim())
        body.clear()
    }
    outsideCode(s.split('\n')) { i, line ->
        val m = BLOCK_RE.find(line) ?: return@outsideCode
        if (i != last + 1) close()
        body += line.substring(m.value.length)
        last = i
    }
    close()
    return out
}

fun hasBlockNote(s: String?): Boolean = blockNotes(s).isNotEmpty()

/** Blocked by itself: there is a `!>` block and it is not done. */
fun ownBlocked(x: Item): Boolean = !x.isDone() && hasBlockNote(x.desc)

/** Removes the n-th block, and a blank line that would stand there twice. */
fun removeBlockNote(s: String, n: Int): String {
    val b = blockNotes(s).getOrNull(n) ?: return s
    val lines = s.split('\n')
    val blankAfter = lines.getOrNull(b.to).isNullOrBlank()
    val blankBefore = b.from == 0 || lines[b.from - 1].isBlank()
    val to = if (blankAfter && blankBefore) minOf(lines.size, b.to + 1) else b.to
    return (lines.take(b.from) + lines.drop(to)).joinToString("\n")
}

fun prependBlockNote(s: String?, text: String): String = "!> $text" + below(s)
