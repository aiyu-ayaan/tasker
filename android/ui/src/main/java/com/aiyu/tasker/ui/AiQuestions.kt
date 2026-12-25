package com.aiyu.tasker.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.text.AiSpot
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** One question and what has come of the answer. Its own object, so that late pieces do not get into the next one. */
@Stable
class Asked(val action: String, val more: String) {
    var answer by mutableStateOf("")
    var running by mutableStateOf(true)
    var cut by mutableStateOf(false)
    var error by mutableStateOf<ApiException?>(null)
    var gone by mutableStateOf(false)
}

/** What the sheet for one text holds. */
@Stable
class AiQuestion(val spot: AiSpot) {
    var asked by mutableStateOf<Asked?>(null)
    var wants by mutableStateOf<String?>(null)
    val typed = mutableStateOf("")
    var long by mutableStateOf(false)
    var job: Job? = null
}

/** The open questions, by the id of their text. Kept above the screens: turning the phone builds those anew. */
class AiQuestions(private val scope: CoroutineScope) {
    private val open = mutableStateMapOf<String, AiQuestion>()

    operator fun get(textId: String): AiQuestion? = open[textId]

    fun open(textId: String, spot: AiSpot) {
        close(textId)
        open[textId] = AiQuestion(spot)
    }

    /** `request` gets what takes the pieces of the answer, and says whether it was cut. */
    fun ask(q: AiQuestion, action: String, more: String, request: suspend (onText: (String) -> Unit) -> Boolean) {
        val now = Asked(action, more)
        q.job?.cancel()
        q.asked = now
        q.wants = null
        q.job = scope.launch {
            try { now.cut = request { now.answer += it } } catch (e: ApiException) { now.error = e } finally { now.running = false }
        }
    }

    fun close(textId: String) { open.remove(textId)?.job?.cancel() }

    /** Forgets every question whose text is not one of these: nothing runs for a text that was left. */
    fun keep(textIds: Collection<String>) { for (id in open.keys.toList()) if (id !in textIds) close(id) }
}
