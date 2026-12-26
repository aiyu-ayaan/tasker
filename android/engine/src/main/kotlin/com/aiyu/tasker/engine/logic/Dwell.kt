package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.DwellState
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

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

private val COUNTED = listOf("status", "prio", "maturity", "mode")
private val WORD = Regex("[a-z]+")

/** The values of the fields that may be counted: fixed lists, never something a person wrote. As `picked` in `src/shared/dwell.ts`. */
fun picked(fields: JsonObject): Map<String, Any> = COUNTED.mapNotNull { k ->
    val v = fields[k] as? JsonPrimitive ?: return@mapNotNull null
    val value: Any? = if (v.isString) v.content.takeIf(WORD::matches) else v.intOrNull
    value?.let { k to it }
}.toMap()

/** What was done, to what, and which field. */
fun changeProps(action: String, kind: String?, changes: JsonObject?): Map<String, Any> = buildMap {
    put("action", action)
    if (kind != null) put("kind", kind)
    if (!changes.isNullOrEmpty()) {
        put("field", changes.keys.singleOrNull() ?: "several")
        putAll(picked(changes))
    }
}
