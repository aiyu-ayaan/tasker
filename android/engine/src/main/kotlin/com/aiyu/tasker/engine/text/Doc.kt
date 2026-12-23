package com.aiyu.tasker.engine.text

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonElement

/** The text of a page or section as a tree, in the shape of ProseMirror's JSON (`design/editor/schema.ts`). */
@Serializable
data class DocNode(
    val type: String,
    val attrs: Map<String, JsonElement> = emptyMap(),
    val content: List<DocNode> = emptyList(),
    val text: String? = null,
    val marks: List<DocMark> = emptyList(),
)

/** `type`: linked, link, em, strong, strike or code. */
@Serializable
data class DocMark(val type: String, val attrs: JsonObject = JsonObject(emptyMap()))

/** Something in a line that is more than its letters: a mark, or `ref`, `image`. */
data class Span(val from: Int, val to: Int, val type: String, val attrs: Map<String, JsonElement> = emptyMap())

/** What a line stands in, from the outside in. */
sealed interface Frame {
    data class Quote(val callout: Boolean = false) : Frame
    /** `number` for ordered lists; `checked` for checklists; `first`: the line that carries the bullet; `column`: the entry is one of several columns. */
    data class Bullet(val number: Int?, val checked: Boolean?, val first: Boolean, val path: List<Int>, val column: Int? = null) : Frame
    /** `path` is that of the table. */
    data class Cell(val row: Int, val column: Int, val columns: Int, val header: Boolean, val align: String?, val path: List<Int>) : Frame
    /** `why` is the reason below the title of a decision. */
    data class Decision(val date: String, val why: Boolean, val path: List<Int>) : Frame
}

/**
 * One line one can write in, or a block without text (`horizontal_rule`, `embed`).
 * In `text` a line break is `\n`, a reference reads `$142` and a picture is one U+FFFC, both under a [Span].
 */
data class Line(
    val path: List<Int>,
    /** paragraph, heading, code_block, question, horizontal_rule, embed, table_cell, table_header, decision_title or decision_why. */
    val type: String,
    val attrs: Map<String, JsonElement>,
    val text: String,
    val spans: List<Span>,
    val frames: List<Frame>,
)

/** A place in the text; `offset` counts in [Line.text]. */
data class Caret(val path: List<Int>, val offset: Int)

/** The page after a change, and where to go on writing. `marks`: what the next letters get instead of the marks before them. */
data class Edited(val doc: DocNode, val caret: Caret?, val marks: Set<String>? = null)

enum class BlockKind { Paragraph, Heading1, Heading2, Heading3, Bullet, Numbered, Check, Quote, Code, Question }
