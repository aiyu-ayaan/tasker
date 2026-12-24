package com.aiyu.tasker.editor

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import kotlinx.serialization.json.*

private fun newId() = java.util.UUID.randomUUID().toString().take(8)
private fun columns(all: List<CatalogColumn>) = JsonArray(all.map { buildJsonObject { put("id", it.id); put("name", it.name); put("type", it.type) } })

/** What a new catalog begins with, as `NEW_CATALOG_COLUMNS` on the web. */
@Composable
fun newCatalogColumns(): List<CatalogColumn> {
    val names = listOf(stringResource(R.string.col_image) to "image", stringResource(R.string.mark_name) to "text", stringResource(R.string.col_task) to "task")
    return remember(names) { names.map { (name, type) -> CatalogColumn(newId(), name, type) } }
}
suspend fun Tasker.createCatalog(projectId: String, name: String, columns: List<CatalogColumn>): String =
    create("catalog", buildJsonObject { put("projectId", projectId); put("name", name); put("columns", columns(columns)) })
private fun rows(all: List<CatalogRow>) = JsonArray(all.map { r -> buildJsonObject { put("id", r.id); put("cells", JsonObject(r.cells)) } })

/** A catalog one can change: its cells, rows and columns. */
@Composable
fun CatalogBox(c: Catalog, may: Boolean) {
    val shell = LocalShell.current
    val t = shell.tasker
    val save = stringResource(R.string.save); val rename = stringResource(R.string.rename); val more = stringResource(R.string.actions_for, c.name)
    val rowTitle = stringResource(R.string.row); val addColumn = stringResource(R.string.add_column)
    var target by remember { mutableStateOf<Pair<CatalogRow, CatalogColumn>?>(null) }
    fun cell(row: CatalogRow, col: CatalogColumn, v: JsonPrimitive) = t.patch("catalog", c.id, mapOf("rows" to rows(c.rows.map { if (it.id == row.id) it.copy(cells = it.cells + (col.id to v)) else it })))
    val pick = rememberImagePicker(c.projectId) { img -> target?.let { (r, col) -> cell(r, col, JsonPrimitive(img.id)) } }
    Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(titleOf(c.name), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
        if (may) {
            TextButton({ t.patch("catalog", c.id, mapOf("rows" to rows(c.rows + CatalogRow(newId())))) }) { Text(stringResource(R.string.add_row)) }
            IconButton({ shell.menu(c.name) {
                val state by t.state.collectAsState()
                val now = state.boot?.catalogs?.find { it.id == c.id } ?: c
                listOf(
                    MenuItem.Entry(rename) { shell.prompt = Prompt(rename, now.name, action = save) { t.patch("catalog", c.id, mapOf("name" to JsonPrimitive(it))) } },
                    MenuItem.Entry(addColumn, sub = { listOf("text" to R.string.col_text, "number" to R.string.col_number, "image" to R.string.col_image, "task" to R.string.col_task).map { (type, name) ->
                        MenuItem.Entry(stringResource(name)) { shell.prompt = Prompt(addColumn, action = save) { t.patch("catalog", c.id, mapOf("columns" to columns(now.columns + CatalogColumn(newId(), it, type)))) } }
                    } }),
                    MenuItem.Head(stringResource(R.string.columns)),
                ) + now.columns.map { col -> MenuItem.Entry(col.name, sub = { listOf(
                    MenuItem.Entry(rename) { shell.prompt = Prompt(rename, col.name, action = save) { n -> t.patch("catalog", c.id, mapOf("columns" to columns(now.columns.map { if (it.id == col.id) it.copy(name = n) else it }))) } },
                    MenuItem.Entry(stringResource(R.string.delete_column), danger = true, enabled = now.columns.size > 1) { t.patch("catalog", c.id, mapOf("columns" to columns(now.columns - col))) },
                ) }) } + listOf(MenuItem.Line, MenuItem.Entry(stringResource(R.string.to_trash), danger = true) { t.trash("catalog", c.id) })
            } }) { Icon(Icons.Rounded.MoreVert, more) }
        }
    }
    CatalogTable(
        c, onCell = if (!may) null else ({ row, col ->
            val old = row.cells[col.id]?.contentOrNull.orEmpty()
            when (col.type) {
                "image" -> { target = row to col; pick() }
                "task" -> shell.menu(col.name) { val ws = t.state.value.ws; listOf(MenuItem.Filter(stringResource(R.string.search)), MenuItem.Entry(stringResource(R.string.none)) { cell(row, col, JsonPrimitive("")) }) + ws?.tasks.orEmpty().filter { it.projectId == c.projectId && !ws!!.isDoc(it) && ws.isActive(it) }.map { x -> MenuItem.Entry("${refText(x.ref)} ${titleOf(x.title)}", check = x.id == old) { cell(row, col, JsonPrimitive(x.id)) } } }
                else -> shell.prompt = Prompt(col.name, old, action = save) { v -> cell(row, col, if (col.type == "number") v.replace(',', '.').toDoubleOrNull()?.let(::JsonPrimitive) ?: JsonPrimitive(v) else JsonPrimitive(v)) }
            }
        }),
        onRow = if (!may) null else ({ row -> shell.menu(rowTitle) { listOf(MenuItem.Entry(stringResource(R.string.delete_row), danger = true) { t.patch("catalog", c.id, mapOf("rows" to rows(c.rows.filter { it.id != row.id }))) }) } }),
    )
}

/** A catalog as a table; the design book is where it is changed. */
@Composable
fun CatalogTable(c: Catalog, modifier: Modifier = Modifier, onCell: ((CatalogRow, CatalogColumn) -> Unit)? = null, onRow: ((CatalogRow) -> Unit)? = null) {
    val shell = LocalShell.current
    val ws = shell.tasker.state.collectAsState().value.ws
    Surface(modifier, MaterialTheme.shapes.medium, MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.horizontalScroll(rememberScrollState())) {
            Row(Modifier.padding(horizontal = 8.dp)) {
                for (col in c.columns) Text(col.name, Modifier.width(140.dp).padding(8.dp), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
            }
            for (row in c.rows) {
                HorizontalDivider(Modifier.width(140.dp * c.columns.size + 16.dp))
                Row(Modifier.padding(horizontal = 8.dp).heightIn(min = 48.dp)) {
                    for (col in c.columns) {
                        val v = row.cells[col.id]?.contentOrNull.orEmpty()
                        Box(Modifier.width(140.dp).heightIn(min = 48.dp).then(if (onCell != null) Modifier.clickable { onCell(row, col) } else Modifier).padding(8.dp)) {
                            when {
                                v.isEmpty() -> {}
                                col.type == "image" -> AsyncImage(shell.tasker.imageUrl(v.substringAfterLast('/'), small = true), null, Modifier.size(56.dp).clip(MaterialTheme.shapes.small), contentScale = ContentScale.Crop)
                                col.type == "task" -> (ws?.task(v) ?: v.removePrefix("$").toIntOrNull()?.let { r -> ws?.tasks?.find { it.ref == r } }).let { t ->
                                    Text(t?.let { titleOf(it.title) } ?: v, if (t != null && onCell == null) Modifier.clickable { shell.tasker.goOn(t.id) } else Modifier, MaterialTheme.colorScheme.primary)
                                }
                                else -> Text(v, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                    if (onRow != null) TextButton({ onRow(row) }) { Text("⋯") }
                }
            }
        }
    }
}
