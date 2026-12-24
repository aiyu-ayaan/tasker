package com.aiyu.tasker.library

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AddAPhoto
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.library.R as Own

/** The names of the providers are names, not words to translate. */
private enum class Provider(val id: String, val label: String, val icon: Int) {
    Google("google", "Google", Own.drawable.ic_google),
    GitHub("github", "GitHub", Own.drawable.ic_github),
    Microsoft("microsoft", "Microsoft", Own.drawable.ic_microsoft);

    /** The mark of GitHub has one colour and takes that of the text. */
    @Composable fun Mark(modifier: Modifier = Modifier) = Icon(painterResource(icon), null, modifier, if (this == GitHub) LocalContentColor.current else Color.Unspecified)
}

internal fun providerNames(c: Connections): String = Provider.entries.filter { p -> p.id in c.available || c.connected.any { it.provider == p.id } }.joinToString { it.label }
internal fun hasConnections(c: Connections): Boolean = c.available.isNotEmpty() || c.connected.isNotEmpty()

@Composable
internal fun Profile(a: Account, connections: Connections?) {
    val t = LocalShell.current.tasker
    val context = LocalContext.current.applicationContext
    var name by kept(Layer.SettingsPart.Part.Profile, "name ${a.name}", a.name)
    var emoji by kept(Layer.SettingsPart.Part.Profile, "avatar ${a.avatar}", a.avatar)
    val d = rememberDoing()
    val saved = stringResource(R.string.saved)
    val pictured = stringResource(R.string.picture_saved)
    val removed = stringResource(R.string.picture_removed)
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { uri -> if (uri != null) d.run { t.setPicture(avatarOf(context, uri)); pictured } }
    LaunchedEffect(Unit) { try { t.loadConnections() } catch (_: ApiException) { /* Then there is no picture to take over. */ } }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        Avatar(a.avatar.ifEmpty { a.name.take(1) }, size = 112.dp)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton({ pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }, enabled = !d.busy) { Icon(Icons.Rounded.AddAPhoto, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.picture_choose)) }
            if (isPicture(a.avatar)) OutlinedButton({ d.run { t.updateAccount(a.name, ""); removed } }, enabled = !d.busy) { Icon(Icons.Rounded.Delete, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.picture_remove)) }
        }
        for (c in connections?.connected.orEmpty()) {
            val p = Provider.entries.find { it.id == c.provider }
            if (p != null && c.picture) OutlinedButton({ d.run { t.takePicture(c.provider); pictured } }, enabled = !d.busy) { p.Mark(Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.picture_from, p.label)) }
        }
        d.Say()
    }
    Block(null) {
        OutlinedTextField(name, { name = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.your_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium)
        if (!isPicture(a.avatar)) OutlinedTextField(emoji, { emoji = it.take(16) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.avatar)) }, supportingText = { Text(stringResource(R.string.avatar_hint)) }, singleLine = true, shape = MaterialTheme.shapes.medium)
        Small(a.email)
        Button({ d.run { t.updateAccount(name.trim(), emoji.trim()); saved } }, enabled = !d.busy && (name != a.name || emoji != a.avatar)) { Text(stringResource(R.string.save)) }
    }
}

/** Accounts elsewhere: connecting goes through the browser, where one is signed in already. */
@Composable
internal fun Connected(c: Connections?) {
    val t = LocalShell.current.tasker
    val uris = LocalUriHandler.current
    val d = rememberDoing()
    val pictured = stringResource(R.string.picture_saved)
    val noBrowser = stringResource(R.string.no_browser)
    LaunchedEffect(Unit) { d.run { t.loadConnections(); null } }
    Text(stringResource(R.string.connected_lead), color = MaterialTheme.colorScheme.onSurfaceVariant)
    d.Say()
    if (c == null) { if (d.busy) Loading(); return }
    for (p in Provider.entries) {
        val mine = c.connected.filter { it.provider == p.id }
        if (mine.isEmpty() && p.id !in c.available) continue
        Block(null) {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                p.Mark()
                Column(Modifier.weight(1f)) { Text(p.label, style = MaterialTheme.typography.titleMedium); Small(if (mine.isEmpty()) stringResource(R.string.not_connected) else mine.joinToString { it.email }) }
                if (mine.isEmpty()) FilledTonalButton({ d.run { runCatching { uris.openUri(t.connectUrl(p.id)) }.fold({ null }) { throw ApiException(noBrowser, 0) } } }, enabled = !d.busy) { Text(stringResource(R.string.connect)) }
                else OutlinedButton({ d.run { t.disconnect(p.id); null } }, enabled = !d.busy) { Text(stringResource(R.string.disconnect)) }
            }
            if (mine.any { it.picture }) TextButton({ d.run { t.takePicture(p.id); pictured } }, enabled = !d.busy) { Text(stringResource(R.string.picture_use)) }
        }
    }
}
