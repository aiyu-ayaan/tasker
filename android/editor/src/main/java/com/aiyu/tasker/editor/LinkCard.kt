package com.aiyu.tasker.editor

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.model.LinkPreview
import kotlinx.coroutines.delay

/** What is behind a link that has a line to itself. Nothing as long as nothing is known. */
@Composable
internal fun LinkCard(url: String, services: EditorServices) {
    var card by remember(url) { mutableStateOf<LinkPreview?>(null) }
    LaunchedEffect(url, services) {
        if (card != null) return@LaunchedEffect
        // It may still be being typed.
        delay(400)
        card = services.preview(url)
    }
    val shown = card ?: return
    val colors = MaterialTheme.colorScheme
    OutlinedCard({ services.openUrl(url) }, Modifier.padding(top = 6.dp, bottom = 10.dp).widthIn(max = 560.dp).fillMaxWidth()) {
        Row(Modifier.height(IntrinsicSize.Min).heightIn(min = 88.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(12.dp), Arrangement.spacedBy(2.dp)) {
                Text(shown.site, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(shown.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (shown.description.isNotEmpty()) Text(shown.description, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            shown.image?.let { AsyncImage(it, null, Modifier.width(120.dp).fillMaxHeight(), contentScale = ContentScale.Crop) }
        }
    }
}
