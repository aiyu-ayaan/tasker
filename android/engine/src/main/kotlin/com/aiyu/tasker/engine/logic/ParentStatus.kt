package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/** Reopening a subtask takes a done parent back into work. Nothing else moves the parent; `null`: it stays. */
fun parentStatusAfter(parent: SetStatus, child: SetStatus): SetStatus? =
    if (parent == SetStatus.Done && child != SetStatus.Done) SetStatus.Progress else null

/** Has open questions and is neither done nor blocked. */
fun ownUnclear(x: Item): Boolean = !x.isDone() && !ownBlocked(x) && hasOpenQuestion(x.desc)

/**
 * What a task shows instead of its own status: blocked by a note in it or below it, else unclear by an open question,
 * else open if it is ready but something below is still open. `null`: its own status counts.
 */
fun implicitStatus(ws: Workspace, t: Task): Status? {
    if (t.isDone()) return null
    val desc = ws.desc(t)
    if (ownBlocked(t) || desc.any(::ownBlocked)) return Status.Blocked
    if (ownUnclear(t) || desc.any(::ownUnclear)) return Status.Unclear
    if (t.status == SetStatus.Ready && desc.any { it.status == SetStatus.Open }) return Status.Open
    return null
}

/** The status one filters by; what comes from subtasks does not count. */
fun ownStatus(x: Item): Status = if (ownBlocked(x)) Status.Blocked else if (ownUnclear(x)) Status.Unclear else x.status.shown()

/** Whether the shown status comes from the task's own text. */
fun ownImplicit(t: Task, implicit: Status?): Boolean =
    (implicit == Status.Unclear && ownUnclear(t)) || (implicit == Status.Blocked && ownBlocked(t))

/** Why a task shows another status than its own. */
sealed interface ImplicitWhy {
    data class QuestionsOpen(val count: Int) : ImplicitWhy
    /** `reason` may be empty. */
    data class Blocked(val reason: String) : ImplicitWhy
    data object SubtaskBlocked : ImplicitWhy
    data object SubtaskUnclear : ImplicitWhy
    data object SubtaskOpen : ImplicitWhy
}

fun implicitWhy(t: Task, implicit: Status?): ImplicitWhy? = when (implicit) {
    Status.Unclear -> if (ownUnclear(t)) ImplicitWhy.QuestionsOpen(openQuestions(t.desc).size) else ImplicitWhy.SubtaskUnclear
    Status.Blocked ->
        if (ownBlocked(t)) ImplicitWhy.Blocked(blockNotes(t.desc).map { it.text }.filter { it.isNotEmpty() }.joinToString(" · "))
        else ImplicitWhy.SubtaskBlocked
    Status.Open -> ImplicitWhy.SubtaskOpen
    else -> null
}
