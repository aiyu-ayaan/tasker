package com.aiyu.tasker.library

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.LibraryBooks
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.pm.PackageInfoCompat
import com.aiyu.tasker.engine.logic.REPOSITORY
import com.aiyu.tasker.ui.Layer
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R

private const val SOURCE = "https://github.com/$REPOSITORY"

@Composable
fun AboutScreen(onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val shell = LocalShell.current
    val alone = shell.tasker.state.collectAsState().value.account?.local == true
    val info = remember { context.packageManager.getPackageInfo(context.packageName, 0) }
    SettingsPage(stringResource(R.string.about), onBack, {
        Block("Tasker") {
            Text(stringResource(R.string.about_version, info.versionName.orEmpty(), PackageInfoCompat.getLongVersionCode(info).toInt()))
            if (alone) {
                Text(stringResource(R.string.about_single_user), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
                Text(stringResource(R.string.about_single_user_hint), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }, {
        SectionTitle(stringResource(R.string.about_developer))
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
            Image(painterResource(com.aiyu.tasker.library.R.drawable.developer), null, Modifier.size(96.dp).clip(CircleShape))
            Text("aiyu-ayaan", style = MaterialTheme.typography.titleLarge)
            Text(stringResource(R.string.about_developer_note), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        Link(Icons.Rounded.Code, "GitHub", "github.com/aiyu-ayaan", "https://github.com/aiyu-ayaan")
        Link(Icons.Rounded.Language, stringResource(R.string.about_portfolio), "aiyu.co.in", "https://aiyu.co.in")
        SectionTitle(stringResource(R.string.about_open_source))
        Link(Icons.Rounded.Code, stringResource(R.string.about_source), "github.com/$REPOSITORY", SOURCE)
        Link(Icons.Rounded.Description, stringResource(R.string.about_license), stringResource(R.string.about_license_hint), "$SOURCE/blob/master/LICENSE")
        Entry(Icons.AutoMirrored.Rounded.LibraryBooks, stringResource(R.string.libraries), stringResource(R.string.libraries_hint), Icons.AutoMirrored.Rounded.KeyboardArrowRight) { shell.open(Layer.Licences) }
        Link(Icons.Rounded.Favorite, stringResource(R.string.about_original), stringResource(R.string.about_original_hint), "https://github.com/tomate-salat")
    })
}

@Composable
private fun Link(icon: ImageVector, title: String, hint: String, url: String) {
    val uris = LocalUriHandler.current
    Entry(icon, title, hint, Icons.AutoMirrored.Rounded.OpenInNew) { runCatching { uris.openUri(url) } }
}

@Composable
private fun Entry(icon: ImageVector, title: String, hint: String, goes: ImageVector, onClick: () -> Unit) = Surface(onClick, shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
    ListItem({ Text(title) }, supportingContent = { Text(hint) }, leadingContent = { Icon(icon, null) }, trailingContent = { Icon(goes, null) }, colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow))
}
