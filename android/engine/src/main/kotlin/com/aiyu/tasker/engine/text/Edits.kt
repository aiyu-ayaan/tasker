package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.JsonElement

/** The page line by line, as the editor shows it. */
fun linesOf(doc: DocNode): List<Line> = TODO("backend")

/** What one can do to a page while writing. All of it is pure: a page goes in, a new one comes out. */
object Edits {
    /** Typing: `[from, to)` of the line becomes `insert`, which takes over the marks before it unless `marks` says otherwise. */
    fun replace(doc: DocNode, path: List<Int>, from: Int, to: Int, insert: String, marks: Set<String>? = null): Edited = TODO("backend")
    /** Enter: splits the line; a list goes on; in an empty list item the list ends. */
    fun enter(doc: DocNode, at: Caret): Edited = TODO("backend")
    /** Backspace at the start of a line: takes back what the line is, or joins it with the one above. */
    fun backspace(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    /** `# `, `- `, `1. `, `[ ] `, `? `, `> `, ``` and --- at the start of a line; `null` if there is none. */
    fun shortcut(doc: DocNode, at: Caret): Edited? = TODO("backend")
    /** strong, em, strike or code. */
    fun toggleMark(doc: DocNode, path: List<Int>, from: Int, to: Int, type: String): Edited = TODO("backend")
    /** `href` null takes the link away. */
    fun setLink(doc: DocNode, path: List<Int>, from: Int, to: Int, href: String?): Edited = TODO("backend")
    /** The place a task was made of. */
    fun link(doc: DocNode, path: List<Int>, from: Int, to: Int, ref: Int): Edited = TODO("backend")
    fun setKind(doc: DocNode, path: List<Int>, kind: BlockKind): Edited = TODO("backend")
    fun kindOf(line: Line): BlockKind = TODO("backend")
    fun toggleCheck(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    fun canIndent(doc: DocNode, path: List<Int>): Boolean = TODO("backend")
    fun canOutdent(doc: DocNode, path: List<Int>): Boolean = TODO("backend")
    fun indent(doc: DocNode, at: Caret): Edited = TODO("backend")
    fun outdent(doc: DocNode, at: Caret): Edited = TODO("backend")
    /** Attributes of the block itself, such as `answer` of a question or `params` of code. */
    fun setAttrs(doc: DocNode, path: List<Int>, attrs: Map<String, JsonElement>): Edited = TODO("backend")
    fun insertRef(doc: DocNode, at: Caret, ref: Int): Edited = TODO("backend")
    fun insertImage(doc: DocNode, at: Caret, src: String, alt: String): Edited = TODO("backend")
    fun insertRule(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    fun insertTable(doc: DocNode, path: List<Int>, column1: String, column2: String): Edited = TODO("backend")
    fun insertDecision(doc: DocNode, path: List<Int>, date: String): Edited = TODO("backend")
    /** `kind`: zeichnung or katalog. */
    fun insertEmbed(doc: DocNode, path: List<Int>, kind: String, name: String): Edited = TODO("backend")
    /** Of the cell at `path`. Removing the last row or column removes the table. */
    fun addRow(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    fun addColumn(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    fun removeRow(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    fun removeColumn(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    /** Removes the block a line belongs to (the list item, the table, the decision). */
    fun removeBlock(doc: DocNode, path: List<Int>): Edited = TODO("backend")
    /** Swaps that block with its neighbour. */
    fun moveBlock(doc: DocNode, path: List<Int>, by: Int): Edited = TODO("backend")
    /** In the document a reference counts as one letter. For cursors on the wire. */
    fun toDocOffset(line: Line, offset: Int): Int = TODO("backend")
    fun toLineOffset(line: Line, docOffset: Int): Int = TODO("backend")
}
