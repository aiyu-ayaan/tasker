package com.aiyu.tasker.engine.logic

/** `$142` points to the task or milestone with that number. Never in the middle of a word, never starting with 0. */
val REF_PATTERN = Regex("""(^|[^A-Za-z0-9_$])\$([1-9][0-9]*)(?![A-Za-z0-9_$])""")

/** All numbers a text refers to. */
fun refsIn(text: String): List<Int> =
    if ('$' !in text) emptyList() else REF_PATTERN.findAll(text).mapNotNull { it.groupValues[2].toIntOrNull() }.toList()
