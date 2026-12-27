package com.aiyu.tasker.onboarding

import com.aiyu.tasker.ui.parts.backShrink
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.Phase
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.ui.LocalScene
import com.aiyu.tasker.ui.LocalShared
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.Provider
import com.aiyu.tasker.ui.parts.TaskerMark
import com.aiyu.tasker.ui.sharedThing
import kotlinx.coroutines.launch

private enum class Step { Landing, Server, SignIn, Unreachable }

/** Everything before the first project: greeting, server, account. [resetToken] comes from a link for a new password. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Onboarding(tasker: Tasker, phase: Phase, resetToken: String?, onResetDone: () -> Unit) {
    var atServer by rememberSaveable { mutableStateOf(false) }
    val step = when (phase) {
        is Phase.SignedOut -> Step.SignIn
        is Phase.Unreachable -> Step.Unreachable
        else -> if (atServer) Step.Server else Step.Landing
    }
    val toStart = Modifier.backShrink(step == Step.Server) { atServer = false }
    Surface(Modifier.fillMaxSize()) {
        SharedTransitionLayout {
            AnimatedContent(
                step, toStart, transitionSpec = { (fadeIn() + slideInVertically { it / 12 }) togetherWith fadeOut() },
                label = "onboarding",
            ) { at ->
                CompositionLocalProvider(LocalShared provides this@SharedTransitionLayout, LocalScene provides this) {
                    when (at) {
                        Step.Landing -> Landing(tasker) { atServer = true }
                        Step.Server -> ServerForm(tasker)
                        Step.SignIn -> (phase as? Phase.SignedOut)?.let { AccountForm(tasker, it, resetToken, onResetDone) { atServer = true } }
                        Step.Unreachable -> (phase as? Phase.Unreachable)?.let { Unreachable(tasker, it) { atServer = true } }
                    }
                }
            }
        }
    }
}

@Composable
private fun Landing(tasker: Tasker, onConnect: () -> Unit) = BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding()) {
    val starting = tasker.state.collectAsState().value.connecting
    val scope = rememberCoroutineScope()
    val wide = maxWidth > maxHeight
    val text = @Composable { modifier: Modifier ->
        Column(modifier.padding(horizontal = 28.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(if (tasker.canWorkAlone) R.string.landing_title_both else R.string.landing_title), Modifier.semantics { heading() }, style = MaterialTheme.typography.displaySmall)
            Text(stringResource(if (tasker.canWorkAlone) R.string.landing_lead_both else R.string.landing_lead), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
            Spacer(Modifier.height(12.dp))
            val size = Modifier.fillMaxWidth().widthIn(max = 420.dp).heightIn(min = 56.dp)
            Button(onConnect, modifier = size, enabled = !starting, shapes = ButtonDefaults.shapes()) {
                Text(stringResource(R.string.landing_connect), style = MaterialTheme.typography.titleMedium)
            }
            if (tasker.canWorkAlone) {
                FilledTonalButton({ scope.launch { tasker.workAlone() } }, modifier = size, enabled = !starting, shapes = ButtonDefaults.shapes()) {
                    if (starting) LoadingIndicator(Modifier.size(32.dp)) else Text(stringResource(R.string.landing_alone), style = MaterialTheme.typography.titleMedium)
                }
                Text(stringResource(R.string.landing_alone_hint), Modifier.widthIn(max = 420.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    if (wide) Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
        Hero(Modifier.weight(1f).fillMaxHeight().padding(24.dp).sharedThing("mark"))
        text(Modifier.weight(1f).verticalScroll(rememberScrollState()))
    } else Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Hero(Modifier.fillMaxWidth().height(this@BoxWithConstraints.maxHeight * .56f).padding(24.dp).sharedThing("mark"))
        text(Modifier.padding(bottom = 28.dp))
    }
}

/** Mark, headline and lead above a form; the column stays readable on a tablet. */
@Composable
private fun Form(title: String, lead: String, content: @Composable ColumnScope.() -> Unit) = Box(
    Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()), Alignment.TopCenter,
) {
    Column(Modifier.widthIn(max = 480.dp).fillMaxWidth().padding(28.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        TaskerMark(Modifier.padding(top = 24.dp).size(56.dp).sharedThing("mark"))
        Text(title, Modifier.padding(top = 12.dp).semantics { heading() }, style = MaterialTheme.typography.headlineLarge)
        Text(lead, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
        Spacer(Modifier.height(4.dp))
        content()
    }
}

@Composable
private fun ErrorText(text: String?) {
    if (text != null) Text(
        text, Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
        MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium,
    )
}

@Composable
private fun GoButton(text: String, busy: Boolean, onClick: () -> Unit) = Button(
    onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !busy, shapes = ButtonDefaults.shapes(),
) {
    if (busy) LoadingIndicator(Modifier.size(32.dp)) else Text(text, style = MaterialTheme.typography.titleMedium)
}

@Composable
private fun ServerForm(tasker: Tasker) {
    var address by rememberSaveable { mutableStateOf("") }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val missing = stringResource(R.string.server_missing)
    val unreachable = stringResource(R.string.server_unreachable)
    val connect: () -> Unit = {
        if (address.isBlank()) error = missing else scope.launch {
            busy = true
            error = null
            try { tasker.useServer(address.trim()) } catch (_: ApiException) { error = unreachable } finally { busy = false }
        }
    }
    Form(stringResource(R.string.server_title), stringResource(R.string.server_lead)) {
        OutlinedTextField(
            address, { address = it; error = null }, Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.server_address)) }, placeholder = { Text(stringResource(R.string.server_example)) },
            singleLine = true, isError = error != null, shape = MaterialTheme.shapes.medium,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go, autoCorrectEnabled = false),
            keyboardActions = KeyboardActions { connect() },
        )
        ErrorText(error)
        GoButton(stringResource(R.string.server_connect), busy, connect)
    }
}

@Composable
private fun Unreachable(tasker: Tasker, phase: Phase.Unreachable, onOther: () -> Unit) =
    if (tasker.onDevice) Form(stringResource(R.string.alone_down_title), stringResource(R.string.alone_down)) {
        ErrorText(phase.reason.ifBlank { null })
        GoButton(stringResource(R.string.try_again), false) { tasker.retry() }
        TextButton({ tasker.forgetServer() }, shapes = ButtonDefaults.shapes()) { Text(stringResource(R.string.alone_leave)) }
    } else Form(stringResource(R.string.server_down_title), stringResource(R.string.server_down, phase.server)) {
        ErrorText(phase.reason.ifBlank { null })
        GoButton(stringResource(R.string.try_again), false) { tasker.retry() }
        TextButton({ onOther(); tasker.forgetServer() }, shapes = ButtonDefaults.shapes()) { Text(stringResource(R.string.server_change)) }
    }

/** `Link`: signed in elsewhere, and now it has to be known whose that is. */
private enum class Mode { In, Up, Reset, Link }

/** As `src/client/Login.tsx`. */
@Composable
private fun AccountForm(tasker: Tasker, phase: Phase.SignedOut, resetToken: String?, onResetDone: () -> Unit, onOther: () -> Unit) {
    val pending = phase.pending
    var mode by rememberSaveable(resetToken, pending?.provider, pending?.email) {
        mutableStateOf(if (resetToken != null) Mode.Reset else if (pending != null) Mode.Link else Mode.In)
    }
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf(phase.email) }
    LaunchedEffect(pending) { if (pending?.taken == true) email = pending.email }
    // Not saved: a password does not belong in the saved state of the activity.
    var password by remember(mode) { mutableStateOf("") }
    var shown by remember { mutableStateOf(false) }
    var keep by rememberSaveable { mutableStateOf(true) }
    var error by remember(mode) { mutableStateOf<String?>(null) }
    var saved by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(phase.failed) { phase.failed?.let { error = it } }
    val scope = rememberCoroutineScope()
    val uris = LocalUriHandler.current
    val noBrowser = stringResource(R.string.no_browser)
    val noEmail = stringResource(R.string.email_missing)
    val noPassword = stringResource(R.string.password_missing)
    fun attempt(what: suspend () -> Unit) {
        if (!busy) scope.launch {
            busy = true
            error = null
            try { what() } catch (e: ApiException) { error = e.message } finally { busy = false }
        }
    }
    val submit: () -> Unit = {
        when {
            mode != Mode.Reset && email.isBlank() -> error = noEmail
            password.isEmpty() -> error = noPassword
            else -> attempt {
                when (mode) {
                    Mode.In -> tasker.signIn(email.trim(), password, keep)
                    Mode.Up -> tasker.signUp(name.trim(), email.trim(), password)
                    Mode.Reset -> { tasker.resetPassword(resetToken.orEmpty(), password); saved = true; mode = Mode.In; onResetDone() }
                    Mode.Link -> tasker.connectPending(email.trim(), password, keep)
                }
            }
        }
    }
    val elsewhere = pending?.let { p -> Provider.entries.find { it.id == p.provider } }
    val from = elsewhere?.label ?: pending?.provider.orEmpty()
    val known = mode == Mode.In || mode == Mode.Link
    val title = when (mode) { Mode.In -> R.string.sign_in; Mode.Up -> R.string.sign_up; Mode.Reset -> R.string.reset_title; Mode.Link -> R.string.whose_title }
    val lead = when (mode) {
        Mode.In -> stringResource(R.string.sign_in_lead, phase.server.substringAfter("://"))
        Mode.Up -> stringResource(R.string.sign_up_lead)
        Mode.Reset -> stringResource(R.string.reset_lead)
        Mode.Link -> if (pending?.taken == true) stringResource(R.string.whose_taken, from) else stringResource(R.string.whose_lead, pending?.email.orEmpty(), from)
    }
    Form(stringResource(title, from), lead) {
        if (phase.ended && mode == Mode.In) Text(stringResource(R.string.session_ended_text), color = MaterialTheme.colorScheme.primary)
        if (saved && mode == Mode.In) Text(stringResource(R.string.reset_saved), color = MaterialTheme.colorScheme.primary)
        if (mode == Mode.Up) OutlinedTextField(
            name, { name = it.take(80) }, Modifier.fillMaxWidth().semantics { contentType = ContentType.PersonFullName },
            label = { Text(stringResource(R.string.field_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        )
        if (mode != Mode.Reset) OutlinedTextField(
            email, { email = it; error = null }, Modifier.fillMaxWidth().semantics { contentType = ContentType.Username },
            label = { Text(stringResource(R.string.field_email)) }, singleLine = true, shape = MaterialTheme.shapes.medium,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next, autoCorrectEnabled = false),
        )
        OutlinedTextField(
            password, { password = it; error = null },
            Modifier.fillMaxWidth().semantics { contentType = if (known) ContentType.Password else ContentType.NewPassword },
            label = { Text(stringResource(R.string.field_password)) }, singleLine = true, shape = MaterialTheme.shapes.medium, isError = error != null,
            supportingText = if (known) null else ({ Text(stringResource(R.string.field_new_password)) }),
            visualTransformation = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
            trailingIcon = {
                IconButton({ shown = !shown }) {
                    Icon(if (shown) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility, stringResource(if (shown) R.string.password_hide else R.string.password_show))
                }
            },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go), keyboardActions = KeyboardActions { submit() },
        )
        ErrorText(error)
        if (known) Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.keep_signed_in), Modifier.weight(1f))
            Switch(keep, { keep = it })
        }
        GoButton(stringResource(when (mode) { Mode.Reset -> R.string.reset_save; Mode.Link -> R.string.whose_connect; else -> title }), busy, submit)
        if (mode == Mode.In || mode == Mode.Up) {
            val others = Provider.entries.filter { it.id in phase.providers }
            if (others.isNotEmpty()) Or()
            for (p in others) Other(stringResource(R.string.sign_in_with, p.label), busy, p) {
                error = null
                runCatching { uris.openUri(tasker.signInUrl(p.id)) }.onFailure { error = noBrowser }
            }
        }
        if (mode == Mode.Link && phase.signUpOpen && pending?.taken == false) {
            Or()
            Other(stringResource(R.string.whose_new), busy) { attempt { tasker.createPending() } }
        }
        when (mode) {
            Mode.In -> {
                if (phase.signUpOpen) Link(R.string.to_sign_up) { mode = Mode.Up }
                Text(stringResource(R.string.forgot), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                Link(R.string.server_change) { onOther(); tasker.forgetServer() }
            }
            Mode.Up -> Link(R.string.to_sign_in) { mode = Mode.In }
            Mode.Reset -> Link(R.string.back_to_sign_in) { mode = Mode.In; onResetDone() }
            Mode.Link -> Link(R.string.back_to_sign_in) { tasker.cancelPending() }
        }
    }
}

@Composable
private fun ColumnScope.Or() = Text(stringResource(R.string.sign_in_or), Modifier.align(Alignment.CenterHorizontally), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)

@Composable
private fun Other(text: String, busy: Boolean, of: Provider? = null, onClick: () -> Unit) = OutlinedButton(
    onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !busy, shapes = ButtonDefaults.shapes(),
) {
    of?.Mark(Modifier.size(20.dp))
    if (of != null) Spacer(Modifier.width(12.dp))
    Text(text)
}

@Composable
private fun Link(text: Int, onClick: () -> Unit) = TextButton(onClick, shapes = ButtonDefaults.shapes()) { Text(stringResource(text)) }
