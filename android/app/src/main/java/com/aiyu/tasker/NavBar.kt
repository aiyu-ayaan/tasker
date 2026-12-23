package com.aiyu.tasker

import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import com.aiyu.tasker.ui.theme.rememberReducedMotion

data class NavTab(val label: String, val icon: ImageVector)

/** Says whether the content was scrolled down, so that the bar can make itself small. Any scroll back up restores it. */
class ScrolledAway(private val threshold: Float) : NestedScrollConnection {
    var away by mutableStateOf(false)
    private var sum = 0f

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        val dy = consumed.y
        if (dy == 0f) return Offset.Zero
        // Counts only what goes against the present state, and starts over when the direction turns.
        sum = if (dy < 0f == away) 0f else if (sum * dy < 0f) dy else sum + dy
        if (kotlin.math.abs(sum) > threshold) { away = !away; sum = 0f }
        return Offset.Zero
    }
}

/** How wide the bar is while small, where there is room. */
fun smallBarWidth(tabs: Int) = 44.dp * tabs + 8.dp

/**
 * Floating pill with one slot per view. Small ([compact]) while the content is scrolled down. Every tab always fits:
 * on narrow screens the slots shrink, and only where there is room does the open tab spell out its name.
 */
@Composable
fun NavBar(tabs: List<NavTab>, selected: Int, compact: Boolean, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val reduced = rememberReducedMotion()
    val motion = MaterialTheme.motionScheme
    val p by animateFloatAsState(if (compact) 1f else 0f, if (reduced) snap() else motion.defaultSpatialSpec(), label = "compact")
    val height = lerp(48.dp, 44.dp, p)
    BoxWithConstraints(modifier.padding(bottom = lerp(12.dp, 4.dp, p).coerceAtLeast(0.dp)), Alignment.Center) {
        val slot = minOf(lerp(50.dp, 44.dp, p), (maxWidth - 8.dp) / tabs.size)
        val named = maxWidth >= 50.dp * tabs.size + 100.dp
        Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = lerp(6.dp, 4.dp, p).coerceAtLeast(0.dp)) {
            Row(Modifier.padding(4.dp).selectableGroup(), verticalAlignment = Alignment.CenterVertically) {
                tabs.forEachIndexed { i, tab ->
                    val on = i == selected
                    val c = MaterialTheme.colorScheme
                    val back by animateColorAsState(if (on) c.primary else Color.Transparent, motion.defaultEffectsSpec(), label = "back")
                    val front by animateColorAsState(if (on) c.onPrimary else c.onSurfaceVariant, motion.defaultEffectsSpec(), label = "front")
                    Row(
                        Modifier.clip(CircleShape).background(back).selectable(on, role = Role.Tab) { onSelect(i) }
                            .semantics(mergeDescendants = true) { contentDescription = tab.label }.height(height),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.width(slot), Alignment.Center) { PopIcon(tab.icon, on, front, Modifier.size(lerp(24.dp, 22.dp, p)), reduced) }
                        AnimatedVisibility(named && on && !compact, enter = if (reduced) EnterTransition.None else expandHorizontally() + fadeIn(), exit = if (reduced) ExitTransition.None else shrinkHorizontally() + fadeOut()) {
                            Text(tab.label, Modifier.padding(end = 16.dp), front, style = MaterialTheme.typography.labelLarge, maxLines = 1, softWrap = false)
                        }
                    }
                }
            }
        }
    }
}

/** Pops in with a small twist when its tab gets selected, not when the bar first shows. */
@Composable
private fun PopIcon(icon: ImageVector, on: Boolean, tint: Color, modifier: Modifier, reduced: Boolean) {
    val pop = remember { Animatable(1f) }
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(on) {
        if (on && shown && !reduced) {
            pop.snapTo(.6f)
            pop.animateTo(1f, spring(Spring.DampingRatioHighBouncy, Spring.StiffnessMediumLow))
        } else pop.snapTo(1f)
        shown = true
    }
    Icon(icon, null, modifier.graphicsLayer { scaleX = pop.value; scaleY = pop.value; rotationZ = (1f - pop.value) * -40f }, tint)
}
