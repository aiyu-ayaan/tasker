package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.DwellState

/** What has to be told to the Dwell library; [said] is what to remember as told. */
data class DwellSteps(val reset: Boolean, val consent: Boolean?, val said: String?)

/** Given what this device said [before] (`<id> <yes or no>`). The same rules as `dwellSteps` in `src/client/dwell.ts`. */
fun dwellSteps(before: String?, me: String, state: DwellState): DwellSteps {
    val yes = state.analytics && state.agreed == true
    val who = before?.substringBefore(' ')
    val said = before?.substringAfter(' ')
    val other = who != null && who != me
    // Before the first answer nothing is recorded, and there is no answer to pass on, unless somebody else's still counts.
    if (!yes && state.agreed == null && (!other || said != "yes")) return DwellSteps(other, if (said == "yes") false else null, before.takeUnless { other })
    val now = "$me ${if (yes) "yes" else "no"}"
    return DwellSteps(other, yes.takeIf { now != before }, now.takeIf { state.agreed != null })
}
