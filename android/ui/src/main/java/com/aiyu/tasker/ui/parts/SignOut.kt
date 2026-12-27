package com.aiyu.tasker.ui.parts

import androidx.compose.ui.Modifier
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R

/** Signs out. Asks first if something was not sent yet, because that is lost with the copy on this device. */
@Composable
fun rememberSignOut(state: TaskerState, before: () -> Unit = {}): () -> Unit {
    val tasker = LocalShell.current.tasker
    val open = state.waiting + state.clashes.size
    var asking by remember { mutableStateOf(false) }
    val go = { asking = false; before(); tasker.signOut() }
    if (asking) AlertDialog(
        { asking = false }, { TextButton(go) { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.error) } },
        Modifier.dialogBack { asking = false },
        dismissButton = { TextButton({ asking = false }) { Text(stringResource(R.string.cancel)) } },
        title = { Text(stringResource(R.string.sign_out_waiting)) }, text = { Text(pluralStringResource(R.plurals.sign_out_waiting_text, open, open)) },
    )
    return { if (open > 0) asking = true else go() }
}
