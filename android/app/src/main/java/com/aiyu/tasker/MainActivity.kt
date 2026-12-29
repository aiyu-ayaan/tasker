package com.aiyu.tasker

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
import com.aiyu.tasker.engine.logic.shortcut
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aiyu.tasker.engine.store.Phase
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.library.DwellPrompt
import com.aiyu.tasker.library.UpdatePrompt
import com.aiyu.tasker.onboarding.Onboarding
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.pages.TakeShared
import com.aiyu.tasker.ui.Shared
import com.aiyu.tasker.ui.Shell
import com.aiyu.tasker.ui.parts.LocalPresent
import com.aiyu.tasker.ui.parts.rememberPresent
import com.aiyu.tasker.ui.theme.TaskerTheme
import com.aiyu.tasker.ui.theme.WithClickHaptics
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var tasker: Tasker
    @Inject lateinit var shell: Shell
    private var resetToken by mutableStateOf<String?>(null)
    private var splashSince by mutableStateOf<Long?>(null)

    override fun attachBaseContext(base: android.content.Context) = super.attachBaseContext(com.aiyu.tasker.ui.AppLocale.wrap(base))

    override fun onCreate(savedInstanceState: Bundle?) {
        // The system builds the mark to its end, over the app that already starts below; `Splash` goes on from there.
        installSplashScreen().setOnExitAnimationListener { system ->
            val began = system.iconAnimationStartMillis
            val past = System.currentTimeMillis() - began
            // 0: the system showed no moving icon (before Android 12, or opened by another app).
            if (began > 0) splashSince = SystemClock.uptimeMillis() - past
            system.view.postDelayed(system::remove, (system.iconAnimationDurationMillis - past).coerceAtLeast(0))
        }
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) open(intent)
        setContent {
            val state by tasker.state.collectAsStateWithLifecycle()
            TaskerTheme(state.settings.theme, state.settings.font) {
                CompositionLocalProvider(LocalShell provides shell) {
                    WithClickHaptics {
                        // While connecting, what was there stays: the request runs in the page that started it.
                        var shown by remember { mutableStateOf(state.phase) }
                        if (state.phase !is Phase.Starting) shown = state.phase
                        val phase = shown
                        // Signed out, or another server: what was asked there goes with it.
                        LaunchedEffect(phase is Phase.Open) { if (phase !is Phase.Open) shell.ai.keep(emptyList()) }
                        if (phase is Phase.Open) CompositionLocalProvider(LocalPresent provides rememberPresent(state)) { Home(state); TakeShared(state) } else if (phase !is Phase.Starting) Onboarding(tasker, phase, resetToken) { resetToken = null }

                        // Only at the start: signing in later has its own signs of loading.
                        var started by rememberSaveable { mutableStateOf(false) }
                        var built by remember { mutableStateOf(false) }
                        if (built && !state.starting) started = true
                        AnimatedVisibility(!started, enter = EnterTransition.None, exit = fadeOut()) { Splash(splashSince) { built = true } }
                        if (started) UpdatePrompt()
                        if (started && phase is Phase.Open) Box(Modifier.fillMaxSize()) { DwellPrompt(state) }
                    }
                }
            }
        }
    }

    /** Closed for good while the process lives on: no request runs on unseen. */
    override fun onDestroy() {
        if (isFinishing) shell.ai.keep(emptyList())
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        shell.byKey = true
        return super.dispatchKeyEvent(event)
    }

    /** Escape does what back does. The system's own stand-in for it does not reach the back callbacks everywhere. */
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode != KeyEvent.KEYCODE_ESCAPE) return super.onKeyDown(keyCode, event)
        onBackPressedDispatcher.onBackPressed()
        return true
    }

    /** Only what no view has taken: Ctrl+Z in a text field stays the field's. */
    override fun onKeyShortcut(keyCode: Int, event: KeyEvent): Boolean {
        val run = shell.shortcuts
        val key = shortcut(event.getUnicodeChar(0).toChar())
        if (!event.isCtrlPressed || run == null || key == null) return super.onKeyShortcut(keyCode, event)
        run(key)
        return true
    }

    private fun open(intent: Intent) {
        if (intent.action == Intent.ACTION_SEND) {
            val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()?.take(100_000)
            if (!text.isNullOrEmpty()) shell.shared = Shared(text, intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty().take(500))
            return
        }
        val link = intent.dataString ?: return
        val token = intent.data?.fragment?.takeIf { it.startsWith("reset=") }?.removePrefix("reset=")
        if (token != null) resetToken = token else tasker.openLink(link)
    }
}
