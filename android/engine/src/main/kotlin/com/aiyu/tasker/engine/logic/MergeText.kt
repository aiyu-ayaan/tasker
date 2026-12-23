package com.aiyu.tasker.engine.logic

private class Change(val from: Int, val to: Int, val text: String)

/** The one stretch of `base` that differs in `next`. */
private fun change(base: String, next: String): Change {
    val from = base.commonPrefixWith(next).length
    val tail = minOf(base.commonSuffixWith(next).length, base.length - from, next.length - from)
    return Change(from, base.length - tail, next.substring(from, next.length - tail))
}

data class Merged(val text: String, val lost: Boolean)

/** As `src/shared/mergeText.ts`: changes in different places are both kept; where they overlap `ours` wins and `lost` says so. */
fun mergeText(base: String, ours: String, theirs: String): Merged {
    if (ours == theirs || theirs == base) return Merged(ours, false)
    if (ours == base) return Merged(theirs, false)
    val a = change(base, ours)
    val b = change(base, theirs)
    if (a.to > b.from && b.to > a.from) return Merged(ours, true)
    val (first, second) = if (a.to <= b.from) a to b else b to a
    return Merged(base.substring(0, first.from) + first.text + base.substring(first.to, second.from) + second.text + base.substring(second.to), false)
}
