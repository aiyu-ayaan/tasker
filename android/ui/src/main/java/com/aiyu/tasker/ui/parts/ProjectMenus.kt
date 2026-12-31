package com.aiyu.tasker.ui.parts

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.switched
import com.aiyu.tasker.engine.logic.takesNote
import com.aiyu.tasker.engine.model.NoteTypes
import com.aiyu.tasker.engine.logic.notePath
import com.aiyu.tasker.engine.logic.projectContent
import com.aiyu.tasker.engine.model.Note
import com.aiyu.tasker.engine.model.Project
import com.aiyu.tasker.engine.model.ProjectMode
import com.aiyu.tasker.engine.store.View
import com.aiyu.tasker.ui.Confirm
import com.aiyu.tasker.ui.Layer
import com.aiyu.tasker.ui.Prompt
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.Shell
import com.aiyu.tasker.ui.theme.hexColor
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

val NoteTypes.label: Int
    get() = when (this) {
        NoteTypes.Both -> R.string.note_types_both
        NoteTypes.Page -> R.string.note_types_page
        NoteTypes.Canvas -> R.string.note_types_canvas
    }

private val ProjectColors = listOf(
    "#2A6B5A" to R.string.color_fir, "#3F63A8" to R.string.color_blue, "#A8651A" to R.string.color_ochre, "#7A4FA0" to R.string.color_violet,
    "#B04A6A" to R.string.color_berry, "#3E8A8A" to R.string.color_teal, "#6B7A2A" to R.string.color_olive, "#8A5A44" to R.string.color_brown,
)

private val ProjectIcons = listOf("📁", "🚀", "💻", "📱", "🌐", "🎮", "🎨", "🧪", "🌱", "🏠", "📚", "⭐")

private val NoIconImage = mapOf("iconImageId" to JsonNull)

/** `iconItems` in `src/client/ui/rowMenu.ts`. */
@Composable
fun iconItems(icons: List<String>, current: String, set: (String) -> Unit): List<MenuItem> =
    icons.chunked(6).map { row -> MenuItem.Chips("", row.map { e -> Chip(e, current == e) { set(e) } }) } +
        listOfNotNull(
            MenuItem.Input(stringResource(R.string.other_icon)) { set(it.trim().take(16)) },
            if (current.isEmpty()) null else MenuItem.Entry(stringResource(R.string.remove_icon)) { set("") },
        )

/** `projectMenu` in `src/client/ui/rowMenu.ts`. */
@Composable
fun projectMenu(shell: Shell, id: String, onPage: () -> Unit = {}): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val ws = state.ws ?: return emptyList()
    val p = ws.project(id) ?: return emptyList()
    val t = shell.tasker
    val copy = rememberCopy()
    val open = MenuItem.Entry(stringResource(R.string.open)) { t.setScope(id); onPage() }
    val copyLink = MenuItem.Entry(stringResource(R.string.copy_link)) { copy(t.api.shareLink(id)) }
    // As `addPage`, which lives with the pages.
    fun make(label: String, canvas: Boolean) = MenuItem.Entry(label) { shell.scope.attempt(shell) { t.openNote(t.addNote(id, null, canvas = canvas)) }; onPage() }
        .takeIf { state.mayEdit(id) && p.takesNote(canvas) && (p.mode != ProjectMode.Tasks || state.pages.any { it.projectId == id }) }
    val newPage = make(stringResource(R.string.new_page), false)
    val newCanvas = make(stringResource(R.string.cv_new), true)
    if (!state.owns(id)) return listOfNotNull(
        open, newPage, newCanvas, copyLink, MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.leave), danger = true, enabled = state.account != null && ws.project(p.parentId) == null) { t.leaveShared(id) },
    )
    val has = state.boot?.let { projectContent(it, id) }
    // Not under itself, nor under what sits below it.
    val above = ws.projects.filter { x -> state.owns(x.id) && notePath(ws.projects, x.id).none { it.id == id } }
    val rename = stringResource(R.string.rename)
    val save = stringResource(R.string.save)
    val forever = stringResource(R.string.delete_forever)
    val foreverText = stringResource(R.string.delete_forever_project, p.name)
    val make = stringResource(R.string.make_private)
    val makeAsk = stringResource(R.string.make_private_ask)
    return listOfNotNull(
        open,
        MenuItem.Entry(stringResource(R.string.new_subproject)) { shell.open(Layer.NewProject(id)) },
        MenuItem.Entry(stringResource(R.string.share_menu)) { shell.open(Layer.Share(id)) }.takeIf { state.account?.local != true },
        MenuItem.Entry(make, danger = true) { shell.confirm = Confirm(make, makeAsk, make) { shell.scope.attempt(shell) { t.api.unshare(id); t.reload() } } }.takeIf { state.boot?.shared?.contains(id) == true },
    ) + listOfNotNull(
        // `onPage` first: beside a rail it also takes away the screens that lie over the view.
        MenuItem.Entry(stringResource(R.string.github_keep)) { onPage(); shell.open(Layer.GithubKeep(id)) }.takeIf { state.github?.on == true },
    ) + listOf(
        MenuItem.Entry(rename) { shell.prompt = Prompt(rename, p.name, action = save) { t.patch("project", id, mapOf("name" to JsonPrimitive(it))) } },
        MenuItem.Entry(stringResource(R.string.marks_cover)) { shell.open(Layer.Marks(id)) },
        MenuItem.Entry(stringResource(R.string.page_icon), sub = {
            // An emoji chosen now has to show, so the picture before it goes.
            iconItems(ProjectIcons, if (p.iconImageId == null) p.icon else "") { t.patch("project", id, mapOf("icon" to JsonPrimitive(it)) + if (p.iconImageId == null) emptyMap() else NoIconImage) } +
                listOfNotNull(
                    MenuItem.Entry(stringResource(R.string.icon_image), check = p.iconImageId != null) { shell.open(Layer.Marks(id)) },
                    MenuItem.Entry(stringResource(R.string.remove_icon_image)) { t.patch("project", id, NoIconImage) }.takeIf { p.iconImageId != null },
                )
        }),
        MenuItem.Entry(stringResource(R.string.colour), sub = {
            ProjectColors.map { (hex, name) ->
                MenuItem.Entry(stringResource(name), { Dot(hexColor(hex), size = 18.dp) }, p.color.equals(hex, ignoreCase = true)) {
                    t.patch("project", id, mapOf("color" to JsonPrimitive(hex)))
                }
            }
        }),
        MenuItem.Entry(stringResource(R.string.project_for), sub = {
            listOf(true, false).map { tasks ->
                // A half that has something in it stays: it would show anyway.
                val next = p.mode.switched(tasks, has)
                MenuItem.Entry(stringResource(if (tasks) R.string.tasks else R.string.pages), check = p.mode != if (tasks) ProjectMode.Notes else ProjectMode.Tasks, enabled = next != null) { t.patch("project", id, mapOf("mode" to JsonPrimitive(next!!.name.lowercase()))) }
            } + if (p.mode == ProjectMode.Tasks && has?.notes != true) emptyList() else listOf(MenuItem.Head(stringResource(R.string.pages))) + NoteTypes.entries.map { k ->
                MenuItem.Entry(stringResource(k.label), check = p.noteTypes == k) { t.patch("project", id, mapOf("noteTypes" to JsonPrimitive(k.name.lowercase()))) }
            }
        }),
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.move_up), enabled = t.canMoveBy(id, -1)) { t.moveBy(id, -1) },
        MenuItem.Entry(stringResource(R.string.move_down), enabled = t.canMoveBy(id, 1)) { t.moveBy(id, 1) },
        MenuItem.Entry(stringResource(R.string.move_under), enabled = above.isNotEmpty() || p.parentId != null, sub = {
            listOf(MenuItem.Entry(stringResource(R.string.top_level), check = p.parentId == null) { t.placeProject(id, null) }) +
                above.map { x -> MenuItem.Entry(x.name, check = p.parentId == x.id) { t.placeProject(id, x.id) } }
        }),
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.new_task)) { t.setScope(id); t.setView(View.Plan); shell.open(Layer.QuickAdd) },
    ) + listOfNotNull(newPage, newCanvas) + listOf(
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.to_trash), danger = true, enabled = ws.projects.size > 1) { t.trash("project", id) },
        MenuItem.Entry(forever, danger = true, enabled = ws.projects.size > 1) { shell.confirm = Confirm(forever, foreverText, forever) { t.destroy("project", id) } },
    )
}

/** `noteMenu` in `src/client/ui/NotesNav.tsx`. */
@Composable
fun noteMenu(shell: Shell, id: String, addPage: (Project?, Note?, Boolean) -> Unit): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val notes = state.boot?.notes.orEmpty()
    val note = notes.find { it.id == id } ?: return emptyList()
    val t = shell.tasker
    val copy = rememberCopy()
    // Nobody else reaches the server of one person alone.
    val share = if (state.account?.local == true) null
    else if (state.owns(note.projectId)) MenuItem.Entry(stringResource(R.string.share_menu)) { shell.open(Layer.Share(id)) }
    else MenuItem.Entry(stringResource(R.string.copy_link)) { copy(t.api.shareLink(id)) }
    if (!state.mayEdit(note.projectId)) return listOfNotNull(share)
    val project = state.ws?.project(note.projectId)
    val sub = MenuItem.Entry(stringResource(R.string.add_subpage)) { addPage(null, note, false) }.takeIf { project.takesNote(false) }
    val subCanvas = MenuItem.Entry(stringResource(R.string.cv_add_subcanvas)) { addPage(null, note, true) }.takeIf { project.takesNote(true) }
    // Its place and the trash are a matter of the project, which is not open here.
    if (state.file == id) return listOfNotNull(sub, subCanvas, share)
    val beside = notes.filter { it.projectId == note.projectId && it.parentId == note.parentId }.sortedBy { it.order }
    val above = beside.getOrNull(beside.indexOf(note) - 1)
    return listOfNotNull(
        sub, subCanvas, share, MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.move_up), enabled = t.canMoveBy(id, -1)) { t.moveBy(id, -1) },
        MenuItem.Entry(stringResource(R.string.move_down), enabled = t.canMoveBy(id, 1)) { t.moveBy(id, 1) },
        MenuItem.Entry(stringResource(R.string.page_in), enabled = above != null) { above?.let { t.placeNote(id, it.id) } },
        MenuItem.Entry(stringResource(R.string.page_out), enabled = note.parentId != null) { t.placeNote(id, notes.find { it.id == note.parentId }?.parentId) },
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.to_trash), danger = true) { t.trash("note", id) },
    )
}
