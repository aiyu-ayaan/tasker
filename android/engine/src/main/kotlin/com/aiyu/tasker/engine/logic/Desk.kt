package com.aiyu.tasker.engine.logic

/** What a hardware keyboard can ask for with Ctrl. */
sealed interface Shortcut {
    data object Search : Shortcut
    data object NewTask : Shortcut
    data object Undo : Shortcut
    data object Settings : Shortcut
    /** The view at this place in the rail, from 0. */
    data class View(val at: Int) : Shortcut
}

/** [key]: the letter or sign on the key, without Ctrl or Shift. */
fun shortcut(key: Char): Shortcut? = when (val c = key.lowercaseChar()) {
    'f', 'k' -> Shortcut.Search
    'n' -> Shortcut.NewTask
    'z' -> Shortcut.Undo
    ',' -> Shortcut.Settings
    in '1'..'7' -> Shortcut.View(c - '1')
    else -> null
}

/**
 * Where a menu of [size] goes that was asked for at [at], in an area of [area] (one direction): it starts there, ends
 * there if it would not fit, and never leaves the area, which keeps [edge] free.
 */
fun menuAt(at: Int, size: Int, area: Int, edge: Int): Int {
    val last = (area - edge - size).coerceAtLeast(edge)
    return (if (at <= last) at else at - size).coerceIn(edge, last)
}
