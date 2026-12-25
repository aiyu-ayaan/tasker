package com.aiyu.tasker.library

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.Centred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private class Library(val name: String, val note: String, val licence: String, val url: String, val texts: List<String>)

private fun <T> JSONArray.all(what: JSONArray.(Int) -> T): List<T> = List(length()) { what(it) }

/** What Tasker is made of, as `src/client/ui/Licences.tsx`. The list is written by `scripts/licences.mjs`. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LicencesScreen(onBack: () -> Unit) {
    val assets = LocalContext.current.assets
    val original = stringResource(R.string.about_original_hint)
    val parts = listOf("android" to R.string.libraries_android, "app" to R.string.libraries_app, "live" to R.string.libraries_live)
    val all by produceState<List<Pair<Int?, List<Library>>>?>(null) {
        value = withContext(Dispatchers.IO) {
            val file = JSONObject(assets.open("licences.json").bufferedReader().use { it.readText() })
            val texts = file.getJSONArray("texts").all { getString(it) }
            listOf(null to listOf(Library("Tasker", original, "MIT", "https://github.com/tomate-salat", listOf(file.getString("tasker"))))) + parts.map { (part, title) ->
                title to file.getJSONArray(part).all { getJSONObject(it) }.map { l ->
                    Library(l.getString("name"), l.getString("version"), l.getString("licence"), l.getString("url"), l.getJSONArray("texts").all { texts[getInt(it)] })
                }
            }
        }
    }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    Scaffold(topBar = {
        TopAppBar({ Text(stringResource(R.string.libraries)) }, navigationIcon = { IconButton(onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) } })
    }) { padding ->
        Centred(720.dp) { x -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = x, end = x, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + 24.dp)) {
            item { Text(stringResource(R.string.libraries_lead), Modifier.padding(16.dp), MaterialTheme.colorScheme.onSurfaceVariant) }
            val shown = all
            if (shown == null) item { Loading() }
            shown?.forEach { (title, list) ->
                if (title != null) item { SectionTitle(stringResource(title)) }
                items(list, { "$title ${it.name} ${it.note}" }) { l ->
                    val key = "$title ${l.name} ${l.note}"
                    Column {
                        ListItem({ Text(l.name) }, Modifier.clickable(role = Role.Button) { open = if (open == key) null else key }, supportingContent = { Text("${l.note}\n${l.licence}") })
                        if (open == key) Texts(l)
                    }
                }
            }
        } }
    }
}

@Composable
private fun Texts(l: Library) = Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
    val uris = LocalUriHandler.current
    TextButton({ runCatching { uris.openUri(l.url) } }, shapes = ButtonDefaults.shapes()) { Text(l.url) }
    for (t in l.texts.ifEmpty { listOf(stringResource(R.string.libraries_no_text)) }) Text(t, style = MaterialTheme.typography.bodySmall)
}
