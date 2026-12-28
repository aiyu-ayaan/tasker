package com.aiyu.tasker.engine.live

import com.aiyu.tasker.engine.text.Caret
import com.aiyu.tasker.engine.text.DocNode
import kotlinx.coroutines.flow.StateFlow

/** Without another letter for this long somebody is no longer writing. */
const val IDLE_MS = 4000L

/**
 * Somebody else at the page. `caret` is where they write, already in terms of the page as it is now. `wroteAt`: when
 * they last wrote (`System.currentTimeMillis`), 0 if they have not since one is here. `at`: the cursor as it came.
 */
data class Person(val id: Int, val name: String, val avatar: String, val guest: Boolean, val caret: Caret?, val wroteAt: Long = 0, val at: String? = null)

data class LivePageState(
    /** null until the text has arrived. */
    val doc: DocNode? = null,
    val canWrite: Boolean = false,
    /** Too long to be stored as a page. */
    val full: Boolean = false,
    /** The server no longer lets one open it. */
    val gone: Boolean = false,
    /** Whether something written here is not confirmed yet. */
    val pending: Boolean = false,
    val people: List<Person> = emptyList(),
    /** One's own caret after others changed the page; moves with the letter beside it. */
    val caret: Caret? = null,
    /** Counts what others changed, so the editor knows when to take [doc] and [caret] over. */
    val remote: Int = 0,
)

/** A page several people write in. Get it with `Tasker.joinPage`, and [leave] it. */
interface LivePage {
    val id: String
    val state: StateFlow<LivePageState>
    /**
     * The whole page after a change; only the difference is sent. `base` is the [LivePageState.remote] that `doc` was
     * built on. False, and nothing changed, if others wrote in between: it would undo what they did.
     */
    fun edit(doc: DocNode, base: Int): Boolean
    fun setCaret(caret: Caret?)
    /** Instead of a caret, in a room without a text: of a project (see `Where`) or a canvas (see `Others`). */
    fun setPlace(at: String?)
    fun undo()
    fun redo()
    fun leave()
}
