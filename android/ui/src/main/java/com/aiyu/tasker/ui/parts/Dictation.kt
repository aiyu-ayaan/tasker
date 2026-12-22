package com.aiyu.tasker.ui.parts

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext

/** Speaking instead of typing, with the phone's own dialog, so the app needs no microphone permission. null: the phone has none. */
@Composable
fun rememberDictation(onHeard: (String) -> Unit): (() -> Unit)? {
    val context = LocalContext.current
    val heard by rememberUpdatedState(onHeard)
    val there = remember { SpeechRecognizer.isRecognitionAvailable(context) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        if (r.resultCode == Activity.RESULT_OK) r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.let { heard(it) }
    }
    if (!there) return null
    return { try { ask.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)) } catch (_: ActivityNotFoundException) { } }
}
