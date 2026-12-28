package com.aiyu.tasker.ui.parts

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.live.IDLE_MS
import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.live.Person
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.engine.store.View
import com.aiyu.tasker.ui.LocalShell
import com.aiyu.tasker.ui.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine

private const val FACES = 5
/** With "all projects" open one is not to join hundreds of rooms. */
private const val MAX_ROOMS = 40

/** Everybody in the open projects, whatever view they are in. */
val LocalPresent = compositionLocalOf<List<Present>> { emptyList() }

data class PersonRow(val person: Person, val writing: Boolean, val where: String? = null, val jump: (() -> Unit)? = null)

/** Tells the others where one is, and says where they are. Once in the app. */
@Composable
fun rememberPresent(state: TaskerState): List<Present> {
    val tasker = LocalShell.current.tasker
    // A page opened by its link has no project around it.
    val alone = state.file != null && state.boot?.projects?.none { it.id == state.file } != false
    // A project the server does not have yet has no room: it is joined once it is there.
    val ids = if (state.boot?.live == true && !alone) state.projectIds.take(MAX_ROOMS).filterNot(state::unsent) else emptyList()
    var rooms by remember { mutableStateOf(emptyList<LivePage>()) }
    var present by remember { mutableStateOf(emptyList<Present>()) }
    DisposableEffect(ids) {
        rooms = ids.mapNotNull(tasker::joinPage)
        val mine = rooms
        onDispose { mine.forEach(LivePage::leave) }
    }
    LaunchedEffect(rooms) {
        if (rooms.isEmpty()) present = emptyList()
        else combine(rooms.map { it.state }) { all -> presentIn(all.map { it.people }) }.collect { present = it }
    }
    var writing by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { tasker.wroteAt.collectLatest { if (it > 0) { writing = true; delay(IDLE_MS); writing = false } } }
    val open = state.selected ?: state.note
    val project = open?.let { id -> state.ws?.item(id)?.projectId ?: state.ws?.release(id)?.projectId ?: state.boot?.notes?.find { it.id == id }?.projectId }
    LaunchedEffect(rooms, state.view, open, project, writing) {
        // What one has open in another project is nobody's business here.
        for (r in rooms) r.setPlace(encodeWhere(Where(state.view, open.takeIf { project == r.id }, writing)))
    }
    return present
}

/** The faces for a top bar. */
@Composable
fun PeopleHere(state: TaskerState) {
    val shell = LocalShell.current
    Faces(LocalPresent.current.map { (p, where) ->
        if (where == null) return@map PersonRow(p, false)
        val note = state.pages.find { it.id == where.item }
        val title = where.item?.let { id -> note?.title ?: state.ws?.item(id)?.title ?: state.ws?.release(id)?.name }
        val view = stringResource(viewName(where.view))
        PersonRow(p, where.writing, if (title.isNullOrBlank()) view else "$view, $title") {
            val t = shell.tasker
            if (t.state.value.view != where.view) t.setView(where.view)
            where.item?.let { t.reveal(it); shell.jump = p.id }
        }
    })
}

/** A tap tells what each of them is doing, and leads there. */
@Composable
fun Faces(people: List<PersonRow>) {
    if (people.isEmpty()) return
    val shell = LocalShell.current
    val names = people.map { personName(it.person) }
    val label = stringResource(R.string.also_here, names.joinToString())
    Row(
        Modifier.animateContentSize().clip(CircleShape).clickable(role = Role.Button) {
            shell.menu(label) {
                // As they are when it opens; who left or moved on in the meantime is only a line that is no longer right.
                people.mapIndexed { i, p ->
                    val doing = stringResource(if (p.writing) R.string.person_writing else R.string.person_idle)
                    MenuItem.Entry(listOfNotNull(names[i], doing, p.where).joinToString(" · "), { Avatar(p.person.avatar.ifEmpty { names[i].take(1) }, size = 28.dp) }, enabled = p.jump != null) { p.jump?.invoke() }
                }
            }
        }.heightIn(min = 48.dp).padding(horizontal = 6.dp).semantics { contentDescription = label },
        Arrangement.spacedBy((-8).dp), Alignment.CenterVertically,
    ) {
        people.take(FACES).forEachIndexed { i, p ->
            Box {
                Avatar(p.person.avatar.ifEmpty { names[i].take(1) }, size = 28.dp)
                if (p.writing) Box(Modifier.align(Alignment.BottomEnd).size(10.dp).background(MaterialTheme.colorScheme.surface, CircleShape).padding(2.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
            }
        }
        if (people.size > FACES) Small("+${people.size - FACES}", Modifier.padding(start = 12.dp))
    }
}

/** The ids of those who write right now in a page. Nobody reports that they stopped, so it looks again every second. */
@Composable
fun whoWrites(people: List<Person>): Set<Int> {
    fun now() = System.currentTimeMillis().let { t -> people.filter { it.caret != null && t - it.wroteAt < IDLE_MS }.map { it.id }.toSet() }
    var ids by remember(people) { mutableStateOf(now()) }
    LaunchedEffect(people) { while (ids.isNotEmpty()) { delay(1000); ids = now() } }
    return ids
}

@Composable
fun personName(p: Person) = when {
    !p.guest -> p.name
    p.name.isBlank() -> stringResource(R.string.guest_n, p.id)
    else -> stringResource(R.string.guest_named, p.name)
}

private fun viewName(v: View) = when (v) {
    View.Notes -> R.string.view_overview
    View.SkillTree -> R.string.view_skilltree
    View.Plan -> R.string.view_plan
    View.Timeline -> R.string.view_timeline
    View.Design -> R.string.view_design
    View.Drawings -> R.string.view_drawings
    View.Images -> R.string.view_images
    View.Archive -> R.string.view_archive
    View.Trash -> R.string.view_trash
}
