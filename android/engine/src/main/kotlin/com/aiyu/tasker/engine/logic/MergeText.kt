package com.aiyu.tasker.engine.logic

private class Change(val from: Int, val to: Int, val text: String)

/** The one stretch of `base` that differs in `next`. */
private fun change(base: String, next: String): Change {
    val from = base.commonPrefixWith(next).length
    val tail = minOf(base.commonSuffixWith(next).length, base.length - from, next.length - from)
    return Change(from, base.length - tail, next.substring(from, next.length - tail))
}

data class Merged(val text: String, val lost: Boolean)

/** Beyond this many pairs of lines, two versions count as different in one stretch. */
private const val MAX_PAIRS = 4_000_000L

private class Hunk(val from: Int, val to: Int, val lines: List<String>)

/** The stretches of lines of `base` that differ in `next`. */
private fun hunks(base: List<String>, next: List<String>): ArrayDeque<Hunk> {
    val out = ArrayDeque<Hunk>()
    var head = 0
    while (head < base.size && head < next.size && base[head] == next[head]) head++
    var tail = 0
    while (tail < minOf(base.size, next.size) - head && base[base.size - 1 - tail] == next[next.size - 1 - tail]) tail++
    val n = base.size - tail - head
    val m = next.size - tail - head
    if (n == 0 && m == 0) return out
    if (n.toLong() * m > MAX_PAIRS) return out.apply { add(Hunk(head, head + n, next.subList(head, head + m))) }
    // Longest common subsequence of what is left.
    val len = Array(n + 1) { IntArray(m + 1) }
    fun same(i: Int, j: Int) = i < n && j < m && base[head + i] == next[head + j]
    for (i in n - 1 downTo 0) for (j in m - 1 downTo 0) len[i][j] = if (same(i, j)) len[i + 1][j + 1] + 1 else maxOf(len[i + 1][j], len[i][j + 1])
    var i = 0
    var j = 0
    while (i < n || j < m) {
        if (same(i, j)) { i++; j++; continue }
        val (i0, j0) = i to j
        while ((i < n || j < m) && !same(i, j)) if (j < m && (i == n || len[i][j + 1] >= len[i + 1][j])) j++ else i++
        out.add(Hunk(head + i0, head + i, next.subList(head + j0, head + j)))
    }
    return out
}

/** As `src/shared/mergeText.ts`: changes in different places are both kept; where they overlap `ours` wins and `lost` says so. With `both`, theirs then follows ours. */
fun mergeText(base: String, ours: String, theirs: String, both: Boolean = false): Merged {
    val whole = mergeSpot(base, ours, theirs)
    if (!whole.lost) return whole
    // Each may have changed several places: line by line, only where they meet has to be decided.
    val lines = base.split('\n')
    val a = hunks(lines, ours.split('\n'))
    val b = hunks(lines, theirs.split('\n'))
    val out = mutableListOf<String>()
    var at = 0
    var lost = false
    while (a.isNotEmpty() || b.isNotEmpty()) {
        val from = minOf(a.firstOrNull()?.from ?: Int.MAX_VALUE, b.firstOrNull()?.from ?: Int.MAX_VALUE)
        var to = from
        val mine = mutableListOf<Hunk>()
        val other = mutableListOf<Hunk>()
        // Everything that overlaps belongs to one spot.
        do {
            var grew = false
            for ((list, taken) in listOf(a to mine, b to other)) while (list.firstOrNull()?.let { it.from < to || it.from == from } == true) {
                val h = list.removeFirst()
                to = maxOf(to, h.to)
                taken += h
                grew = true
            }
        } while (grew)
        fun with(changes: List<Hunk>): String {
            var k = from
            val now = mutableListOf<String>()
            for (h in changes) { now += lines.subList(k, h.from); now += h.lines; k = h.to }
            return (now + lines.subList(k, to)).joinToString("\n")
        }
        val spot = mergeSpot(lines.subList(from, to).joinToString("\n"), with(mine), with(other))
        lost = lost || spot.lost
        val text = if (both && spot.lost) listOf(with(mine), with(other)).filter { it.isNotEmpty() }.joinToString("\n") else spot.text
        out += lines.subList(at, from)
        // No line at all is something else than an empty one.
        if (text.isNotEmpty() || (mine + other).any { it.lines.isNotEmpty() }) out += text
        at = to
    }
    return Merged((out + lines.subList(at, lines.size)).joinToString("\n"), lost)
}

/** As if each had changed one stretch. */
private fun mergeSpot(base: String, ours: String, theirs: String): Merged {
    if (ours == theirs || theirs == base) return Merged(ours, false)
    if (ours == base) return Merged(theirs, false)
    val a = change(base, ours)
    val b = change(base, theirs)
    if (a.to > b.from && b.to > a.from) return Merged(ours, true)
    val (first, second) = if (a.to <= b.from) a to b else b to a
    return Merged(base.substring(0, first.from) + first.text + base.substring(first.to, second.from) + second.text + base.substring(second.to), false)
}

/** Where a place in `from` lies in `to`, which differs from it in one stretch. */
fun shiftOver(from: String, to: String, at: Int): Int {
    val c = change(from, to)
    return if (at <= c.from) at else if (at >= c.to) at + to.length - from.length else c.from
}
