package com.aiyu.tasker.library

import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.dwellSteps
import com.aiyu.tasker.engine.logic.id
import com.aiyu.tasker.engine.model.DwellState
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import io.github.aiyuayaan.dwell.Dwell
import io.github.aiyuayaan.dwell.DwellConfig
import io.github.aiyuayaan.dwell.FeedbackKind
import io.github.aiyuayaan.dwell.feedback.DwellFeedbackDialog
import io.github.aiyuayaan.dwell.feedback.FeedbackOptions
import kotlinx.coroutines.delay

/**
 * Usage data and feedback, as `src/client/dwell.ts`. The library asks its server for settings as soon as it starts, so
 * it starts only after a yes or for the feedback form. It takes one address for as long as the app runs: with another
 * server it rests until the next start.
 */
internal object Usage {
    private const val SAID = "said"
    private var target: String? = null

    private fun targetOf(s: DwellState) = "${s.url} ${s.appKey}"
    /** The library runs for this server, or can still be started for it. */
    fun ready(s: DwellState?): Boolean = s != null && (target == null || targetOf(s) == target)

    private fun start(context: Context, s: DwellState) {
        if (target != null) return
        Dwell.start(context, DwellConfig(s.url, s.appKey))
        target = targetOf(s)
    }

    private fun tell(context: Context, state: DwellState, me: String) {
        val kept = context.getSharedPreferences("dwell", Context.MODE_PRIVATE)
        val step = dwellSteps(kept.getString(SAID, null), me, state)
        if (step.reset) Dwell.reset()
        step.consent?.let(Dwell::setConsent)
        kept.edit().putString(SAID, step.said).apply()
    }

    /** Before the feedback form shows. */
    fun open(context: Context, state: DwellState, me: String) {
        start(context, state)
        if (ready(state)) tell(context, state, me)
    }

    suspend fun follow(context: Context, tasker: Tasker, state: DwellState?, me: String) {
        val counts = state != null && state.analytics && state.agreed == true
        if (counts) start(context, state!!)
        if (state == null || !ready(state)) {
            tasker.onCount = null
            if (target != null) {
                Dwell.setConsent(false)
                context.getSharedPreferences("dwell", Context.MODE_PRIVATE).edit().remove(SAID).apply()
            }
            return
        }
        if (target == null) { tasker.onCount = null; return }
        tell(context, state, me)
        tasker.onCount = if (counts) Dwell::track else null
        if (counts && state.linked) try { tasker.dwellToken()?.let(Dwell::identify) } catch (_: ApiException) { /* At the next start. */ }
    }
}

/** How long somebody works before they are asked for an opinion. */
private const val SETTLED_MS = 2 * 60_000L

/** The two questions, each asked once: may usage be counted, and later how one likes it. Never both in one visit. */
@Composable
fun BoxScope.DwellPrompt(state: TaskerState) {
    val t = LocalShell.current.tasker
    val context = LocalContext.current
    val me = state.account?.id ?: return
    val boot = state.boot ?: return
    val dwell = boot.dwell
    var settled by rememberSaveable { mutableStateOf(false) }
    /** Stays although the server already knows that it was asked. */
    var rating by rememberSaveable { mutableStateOf(false) }
    var answered by rememberSaveable { mutableStateOf(false) }
    var form by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(me, dwell?.copy(askFeedback = false)) { Usage.follow(context, t, dwell, me) }
    LaunchedEffect(state.view) { t.count("view_opened", mapOf("view" to state.view.id), state.scope) }
    LaunchedEffect(Unit) { delay(SETTLED_MS); settled = true }

    val wantsConsent = dwell?.analytics == true && dwell.agreed == null
    val wantsRating = dwell?.askFeedback == true && Usage.ready(dwell) && settled && !wantsConsent && !answered
    // Only once the server has noted it: else the next start would ask again.
    LaunchedEffect(wantsRating) { if (wantsRating) try { t.answerDwell(feedbackAsked = true); rating = true } catch (_: ApiException) { /* Another time. */ } }

    if (wantsConsent) {
        fun answer(agreed: Boolean) { answered = true; t.shareUsage(agreed) }
        Question(stringResource(R.string.usage_consent_title), stringResource(R.string.usage_consent_text), stringResource(R.string.usage_no), { answer(false) }, stringResource(R.string.usage_yes)) { answer(true) }
    } else if (rating) {
        Question(stringResource(R.string.usage_rate_title), stringResource(R.string.usage_rate_text), stringResource(R.string.usage_not_now), { rating = false }, stringResource(R.string.usage_rate)) { rating = false; dwell?.let { Usage.open(context, it, me) }; form = true }
    }
    if (form) DwellFeedbackDialog({ form = false }, options = FeedbackOptions(kind = FeedbackKind.RATING))
}

/** Over the page, above the bar at the bottom; one can go on working beside it. */
@Composable
private fun BoxScope.Question(title: String, text: String, no: String, onNo: () -> Unit, yes: String, onYes: () -> Unit) = Surface(
    Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(start = 16.dp, end = 16.dp, bottom = 88.dp).widthIn(max = 420.dp).semantics { paneTitle = title },
    shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 6.dp,
) {
    Column(Modifier.padding(start = 20.dp, end = 12.dp, top = 16.dp, bottom = 8.dp)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        Text(text, Modifier.padding(top = 4.dp, end = 8.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(Modifier.align(Alignment.End).padding(top = 4.dp)) { TextButton(onNo) { Text(no) }; TextButton(onYes) { Text(yes) } }
    }
}

/** The same in the settings, where the answer can be changed. */
@Composable
internal fun UsageSettings(state: TaskerState) {
    val t = LocalShell.current.tasker
    val dwell = state.boot?.dwell ?: return
    var form by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current
    val me = state.account?.id ?: return
    val clear = ListItemDefaults.colors(containerColor = Color.Transparent)
    if (dwell.analytics) ListItem(
        { Text(stringResource(R.string.usage_share)) },
        Modifier.toggleable(dwell.agreed == true, role = Role.Switch, onValueChange = t::shareUsage),
        supportingContent = { Text(stringResource(R.string.usage_consent_text)) }, trailingContent = { Switch(dwell.agreed == true, null) }, colors = clear,
    )
    if (dwell.feedback) {
        val ready = Usage.ready(dwell)
        ListItem(
            { Text(stringResource(R.string.usage_send)) },
            supportingContent = { Text(stringResource(if (ready) R.string.usage_send_hint else R.string.usage_restart)) },
            trailingContent = { FilledTonalButton({ Usage.open(context, dwell, me); form = true }, enabled = ready) { Text(stringResource(R.string.usage_write)) } }, colors = clear,
        )
    }
    if (form) DwellFeedbackDialog({ form = false })
}
