package com.aiyu.tasker

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aiyu.tasker.engine.store.Phase
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.onboarding.Onboarding
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.Shell
import com.aiyu.tasker.ui.theme.TaskerTheme
import com.aiyu.tasker.ui.theme.WithClickHaptics
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var tasker: Tasker
    @Inject lateinit var shell: Shell
    private var resetToken by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen().setKeepOnScreenCondition { tasker.state.value.phase is Phase.Starting }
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
                        if (phase is Phase.Open) Home(state) else if (phase !is Phase.Starting) Onboarding(tasker, phase, resetToken) { resetToken = null }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    private fun open(intent: Intent) {
        val link = intent.dataString ?: return
        val token = intent.data?.fragment?.takeIf { it.startsWith("reset=") }?.removePrefix("reset=")
        if (token != null) resetToken = token else tasker.openLink(link)
    }
}
