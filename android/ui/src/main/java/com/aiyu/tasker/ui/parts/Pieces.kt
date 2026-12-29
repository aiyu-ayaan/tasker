package com.aiyu.tasker.ui.parts

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.graphics.shapes.RoundedPolygon
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import com.aiyu.tasker.engine.model.Project
import com.aiyu.tasker.engine.model.isPicture
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.theme.hexColor
import com.aiyu.tasker.ui.theme.tagColors
import kotlinx.coroutines.launch

@Composable
fun Dot(color: Color, modifier: Modifier = Modifier, size: Dp = 10.dp) = Box(modifier.size(size).background(color, CircleShape))

/** Stands before a project's name: its picture, its emoji, or the dot in its colour. While the picture is on its way, gone or sealed, one of the others is there. */
@Composable
fun ProjectMark(p: Project?, size: Dp = 10.dp) {
    val id = p?.iconImageId ?: return PlainMark(p, size)
    var shown by remember(id) { mutableStateOf(false) }
    Box(contentAlignment = Alignment.Center) {
        if (!shown) PlainMark(p, size)
        AsyncImage(
            LocalShell.current.tasker.imageUrl(id, small = true), null, Modifier.size(if (size > 12.dp) 24.dp else 18.dp).clip(MaterialTheme.shapes.extraSmall),
            onState = { shown = it is AsyncImagePainter.State.Success }, contentScale = ContentScale.Crop,
        )
    }
}

@Composable
private fun PlainMark(p: Project?, size: Dp) = if (p?.icon.isNullOrEmpty()) Dot(hexColor(p?.color), size = size)
else Text(p!!.icon, Modifier.clearAndSetSemantics {}, style = if (size > 12.dp) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium, maxLines = 1)

/** A label in the hue of its name; [faded] if it is inherited. */
@Composable
fun Tag(name: String, modifier: Modifier = Modifier, faded: Boolean = false, onClick: (() -> Unit)? = null) {
    val (back, front) = tagColors(name)
    Text(
        name,
        modifier.clip(MaterialTheme.shapes.extraSmall)
            .background(if (faded) back.copy(alpha = .5f) else back)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 7.dp, vertical = 2.dp),
        if (faded) front.copy(alpha = .75f) else front, style = MaterialTheme.typography.labelMedium, maxLines = 1,
    )
}

/** Nothing here, and what to do about it. */
@Composable
fun EmptyState(icon: ImageVector, title: String, text: String? = null, modifier: Modifier = Modifier, shape: RoundedPolygon = MaterialShapes.Cookie7Sided, action: (@Composable () -> Unit)? = null) =
    Column(modifier.fillMaxWidth().padding(32.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        ShapeIcon(icon, shape, MaterialTheme.colorScheme.primaryContainer, MaterialTheme.colorScheme.onPrimaryContainer, size = 88.dp)
        Text(title, Modifier.padding(top = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        if (text != null) Text(text, Modifier.widthIn(max = 420.dp), MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        action?.invoke()
    }

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, count: String? = null, action: (@Composable () -> Unit)? = null) = FlowRow(
    modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Arrangement.Center, itemVerticalAlignment = Alignment.CenterVertically,
) {
    Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
    if (count != null) Text(count, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
    Spacer(Modifier.weight(1f))
    action?.invoke()
}

/** The person's picture, emoji or letters. */
@Composable
fun Avatar(text: String, modifier: Modifier = Modifier, size: Dp = 40.dp) = Box(
    modifier.size(size).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer), Alignment.Center,
) {
    if (isPicture(text)) AsyncImage(LocalShell.current.tasker.absolute(text), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    else Text(text.ifEmpty { "🙂" }, color = MaterialTheme.colorScheme.onPrimaryContainer, style = if (size > 64.dp) MaterialTheme.typography.displayMedium else MaterialTheme.typography.titleMedium, maxLines = 1)
}

@Composable
fun rememberCopy(): (String) -> Unit {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    return { text -> scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, text))) } }
}
