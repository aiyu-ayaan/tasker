package com.aiyu.tasker

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*

/**
 * What the floating bar is on a phone, at the left edge: every view and the trash, above them the projects and the
 * button for new things, at the foot search, settings and oneself. Too low for all of it, it scrolls.
 */
@Composable
internal fun Rail(state: TaskerState, views: List<View>, add: (() -> Unit)?, full: Boolean, onMenu: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val over = shell.layers.lastOrNull { !it.sheet && it !is Layer.Viewer }
    // What lies over the views gives way to the one that is chosen.
    fun show(layer: Layer?) { shell.layers.removeAll { !it.sheet }; layer?.let(shell::open) }
    val settings = over == Layer.Settings || over is Layer.SettingsPart && over.part != Layer.SettingsPart.Part.Profile || over == Layer.About
    val profile = over is Layer.SettingsPart && over.part == Layer.SettingsPart.Part.Profile
    // 80 dp is what `panes` counts with.
    NavigationRail(Modifier.width(80.dp).pane(stringResource(R.string.pane_rail)), containerColor = MaterialTheme.colorScheme.surfaceContainerLow) {
        BoxWithConstraints(Modifier.weight(1f)) {
            Column(Modifier.verticalScroll(rememberScrollState()).heightIn(min = maxHeight), Arrangement.SpaceBetween, Alignment.CenterHorizontally) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    IconButton(onMenu) { Icon(Icons.Rounded.Menu, stringResource(R.string.menu_open)) }
                    if (add != null) FloatingActionButton(add, Modifier.padding(vertical = 8.dp), elevation = FloatingActionButtonDefaults.elevation(0.dp, 0.dp, 0.dp, 0.dp)) { Icon(Icons.Rounded.Add, stringResource(R.string.create)) }
                    for (v in views + listOfNotNull(View.Trash.takeIf { state.file == null })) NavigationRailItem(
                        over == null && state.view.shownIn(views) == v,
                        {
                            show(null)
                            // Where nothing stands beside, what is open would hide the view just chosen.
                            if (full) { t.select(null); t.openNote(null) }
                            t.setView(v)
                        },
                        { Icon(v.icon, null) },
                        label = { Text(stringResource(v.label), textAlign = TextAlign.Center, maxLines = 2) },
                    )
                }
                Column(Modifier.padding(top = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    @Composable fun foot(on: Boolean, onClick: () -> Unit, content: @Composable () -> Unit) =
                        IconButton(onClick, colors = if (on) IconButtonDefaults.filledTonalIconButtonColors() else IconButtonDefaults.iconButtonColors(), content = content)
                    foot(over == Layer.Search, { show(Layer.Search) }) { Icon(Icons.Rounded.Search, stringResource(R.string.search)) }
                    foot(settings, { show(Layer.Settings) }) { Icon(Icons.Rounded.Settings, stringResource(R.string.settings)) }
                    state.account?.let { a ->
                        val name = stringResource(R.string.profile)
                        foot(profile, { show(Layer.SettingsPart(Layer.SettingsPart.Part.Profile)) }) { Avatar(a.avatar.ifEmpty { a.name.take(1) }, Modifier.semantics { contentDescription = name }, 32.dp) }
                    }
                }
            }
        }
    }
}
