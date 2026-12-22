package com.aiyu.tasker.ui.parts

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.aiyu.tasker.engine.model.Maturity
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.theme.taskColors

val Maturity.label: Int get() = when (this) {
    Maturity.Idea -> R.string.mat_idea
    Maturity.Draft -> R.string.mat_draft
    Maturity.Settled -> R.string.mat_settled
    Maturity.Discarded -> R.string.mat_discarded
}

/** As it is stored. */
val Maturity.key: String get() = when (this) { Maturity.Idea -> "idee"; Maturity.Draft -> "entwurf"; Maturity.Settled -> "fest"; Maturity.Discarded -> "verworfen" }

@Composable
fun maturityColor(m: Maturity): Color = when (m) {
    Maturity.Idea -> MaterialTheme.colorScheme.outline
    Maturity.Draft -> MaterialTheme.taskColors.unclear
    Maturity.Settled -> MaterialTheme.taskColors.ok
    Maturity.Discarded -> MaterialTheme.colorScheme.outlineVariant
}
