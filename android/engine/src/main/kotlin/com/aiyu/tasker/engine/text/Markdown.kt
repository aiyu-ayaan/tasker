package com.aiyu.tasker.engine.text

/** Like `parseMarkdown` in `src/client/design/editor/markdown.ts`; empty text gives one empty line. */
fun parseMarkdown(text: String): DocNode = TODO("backend")

/** Like `serializeMarkdown` there. */
fun serializeMarkdown(doc: DocNode): String = TODO("backend")

/** A page always ends with a line to write in. */
fun withTrailingLine(doc: DocNode): DocNode = TODO("backend")
