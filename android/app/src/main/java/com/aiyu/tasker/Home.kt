package com.aiyu.tasker

import com.aiyu.tasker.ui.parts.backShrink
import com.aiyu.tasker.library.EmptyTrashButton
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import com.aiyu.tasker.ui.parts.atMost
import com.aiyu.tasker.engine.logic.Shortcut
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.geometry.Offset
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.ProjectMode
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.library.*
import com.aiyu.tasker.pages.*
import com.aiyu.tasker.plan.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import com.aiyu.tasker.ui.theme.rememberReducedMotion
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What fills the screen: the view itself, or something opened from it that grows out of its row. */
private sealed interface Scene {
    data object Main : Scene
    data class Item(val id: String) : Scene
    data class Page(val id: String) : Scene
    data class Over(val layer: Layer) : Scene
    /** One for all settings pages beside their list, so that the list is not made anew with each. */
    data object Settings : Scene
}

internal val View.icon: ImageVector get() = when (this) {
    View.Notes -> Icons.Rounded.Home
    View.SkillTree -> Icons.Rounded.AccountTree
    View.Plan -> Icons.Rounded.Checklist
    View.Timeline -> Icons.Rounded.CalendarMonth
    View.Design -> Icons.Rounded.AutoStories
    View.Drawings -> Icons.Rounded.Draw
    View.Images -> Icons.Rounded.Image
    View.Archive -> Icons.Rounded.Inventory2
    View.Trash -> Icons.Rounded.Delete
}
internal val View.label: Int get() = when (this) {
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

/** The view that shows: one the project no longer has gives way to the overview. */
internal fun View.shownIn(views: List<View>) = takeIf { it in views || it == View.Trash } ?: View.Notes

@Composable
private fun viewsOf(state: TaskerState): List<View> {
    val ws = state.ws ?: return emptyList()
    val boot = state.boot ?: return emptyList()
    val parts = remember(boot, state.projectIds) { shownParts(boot, ws.projects.filter { it.id in state.projectIds }) }
    return remember(parts, state.file) { listOfNotNull(View.Notes, View.SkillTree.takeIf { parts.tasks }, View.Plan.takeIf { parts.tasks }, View.Timeline.takeIf { parts.tasks }, View.Design.takeIf { parts.tasks }, View.Drawings.takeIf { parts.tasks }, View.Images, View.Archive.takeIf { parts.tasks }) }
}

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Home(state: TaskerState) {
    val shell = LocalShell.current
    val ws = state.ws
    if (ws == null || state.boot == null) return Waiting(state)
    if (ws.projects.isEmpty() && state.boot!!.notes.isEmpty() && state.boot!!.sharedNotes.isEmpty()) return Surface {
        // Somebody new on this server may want to bring a project along instead of making one.
        if (Layer.GithubRestore in shell.layers) {
            Box(Modifier.backShrink { shell.close(Layer.GithubRestore) }) { GithubRestoreScreen(state) { shell.close(Layer.GithubRestore) } }
        } else FirstProject(state)
    }
    val side = hasSidePane()
    val alone = state.file != null && state.ws?.project(state.file) == null
    // A picture in full lies over the screen it was opened from, which stays as it is underneath.
    val viewer = shell.layers.lastOrNull { !it.sheet } as? Layer.Viewer
    val over = shell.layers.lastOrNull { !it.sheet && it !is Layer.Viewer }
    // A section of the design book, chosen where the book has room for its page, is not a task open beside.
    val still = windowPanes(false, state.projectsFolded)
    val room = windowWidth() - (if (still.projects) 380 else 80).dp >= 840.dp && still.widths != Widths.Compact && !alone
    fun bookShows(s: TaskerState) = room && s.view == View.Design && s.selected?.let(ws::task)?.let { ws.isDoc(it) && it.projectId == s.scope } == true
    val reading = bookShows(state)
    var read by rememberSaveable { mutableStateOf<String?>(null) }
    if (reading) read = state.selected
    // Elsewhere it would turn up at the side: leaving the book closes it.
    LaunchedEffect(state.view, state.scope) { if (!reading && read != null && state.selected == read) shell.tasker.select(null) }
    val itemOpen = state.selected.takeUnless { reading }
    val open = over == null && (itemOpen != null || state.note != null && state.view != View.Notes)
    val panes = windowPanes(open, state.projectsFolded)
    val compact = panes.widths == Widths.Compact
    val wideEnough = !compact && !alone && over !is Layer.DrawingEditor
    val fixed = wideEnough && panes.projects
    val page = over?.takeIf { it.ofSettings }
    val two = page != null && panes.widths >= Widths.Expanded
    // Beside the list one page takes the place of another, but what lies behind the profile leads back to it.
    val closesAll = two && (page as? Layer.SettingsPart)?.behindProfile != true
    // What was half written ends with the layer it was written in; settings that close take all their parts along.
    var were by remember { mutableStateOf(shell.layers.toList()) }
    LaunchedEffect(shell.layers.toList()) {
        val now = shell.layers.toList()
        val gone = (were - now.toSet()).toSet()
        val closed = now.none { it.ofSettings }
        shell.drafts.keys.removeAll { (owner, _) -> owner in gone || closed && owner is Layer.SettingsPart }
        were = now
    }
    // The list lies under its page, so that a narrower window leads back to it.
    LaunchedEffect(two, page) { if (two && Layer.Settings !in shell.layers) shell.layers.add(shell.layers.indexOfFirst { it.ofSettings }.coerceAtLeast(0), Layer.Settings) }
    // A page opened from a task takes its place where the two cannot stand side by side.
    SideEffect { shell.tasker.sideBySide = side }
    // What stands in the middle and at the side: of now, and of the place back would lead to.
    fun scenes(s: TaskerState, layers: List<Layer>): Pair<Scene, Scene?> {
        val top = layers.lastOrNull { !it.sheet && it !is Layer.Viewer }
        val item = s.selected.takeUnless { bookShows(s) }
        // Beside the overview a page is the main thing and a task lies next to it; elsewhere both stand at the side.
        val main = when {
            // Settings from 840 dp: the list and the chosen page side by side.
            top != null && top.ofSettings && panes.widths >= Widths.Expanded -> Scene.Settings
            top != null -> Scene.Over(top)
            !side && item != null -> Scene.Item(item)
            s.note != null && (!side || s.view == View.Notes) -> Scene.Page(s.note!!)
            else -> Scene.Main
        }
        val beside = if (!side || top != null) null else when {
            item != null -> Scene.Item(item)
            s.note != null && s.view != View.Notes -> Scene.Page(s.note!!)
            else -> null
        }
        return main to beside
    }
    val (main, beside) = scenes(state, shell.layers)
    // A canvas gets all the room: with the projects folded away the rail goes too, and its page has the button that opens them.
    val board = wideEnough && !fixed && (main as? Scene.Page)?.let { p -> state.boot?.notes?.find { it.id == p.id }?.isCanvas } == true
    val rail = wideEnough && !board
    // A question to the AI ends when its text is left. Not keyed by the width: a turned phone has left nothing.
    LaunchedEffect(state.note, state.selected, state.view, state.scope, over) {
        shell.ai.keep(listOf(main, beside).mapNotNull { (it as? Scene.Item)?.id ?: (it as? Scene.Page)?.id } + listOfNotNull(state.selected.takeIf { reading }))
    }
    val back: () -> Unit = {
        when {
            closesAll && shell.layers.lastOrNull() == over -> shell.layers.removeAll { it.ofSettings }
            shell.layers.isNotEmpty() -> shell.close()
            state.trail.isNotEmpty() && shell.tasker.back() -> {}
            itemOpen != null -> shell.tasker.select(null)
            state.note != null -> shell.tasker.openNote(null)
            state.multi.isNotEmpty() -> shell.tasker.setMulti(emptySet())
            else -> shell.tasker.setView(View.Notes)
        }
    }
    // As [back], without going there.
    fun before(): Pair<Scene, Scene?> {
        val layers = shell.layers.toList()
        return when {
            closesAll && layers.lastOrNull() == over -> scenes(state, layers.filterNot { it.ofSettings })
            layers.isNotEmpty() -> scenes(state, layers.dropLast(1))
            else -> scenes(shell.tasker.peek() ?: when {
                itemOpen != null -> state.copy(selected = null)
                state.note != null -> state.copy(note = null)
                state.multi.isNotEmpty() -> state
                else -> state.copy(view = View.Notes, note = null)
            }, layers)
        }
    }
    // Off where there is nothing to go back to: the system then shows its own way out.
    val swipe = rememberBackSwipe(main, shell.layers.isNotEmpty() || state.trail.isNotEmpty() || state.selected != null || state.note != null && !alone || state.multi.isNotEmpty() || state.view != View.Notes, { before() }, { beside }, back)
    val kept = rememberSaveableStateHolder()
    val focus = LocalFocusManager.current
    LaunchedEffect(viewer != null) { if (viewer != null) focus.clearFocus() }
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    LaunchedEffect(fixed) { if (fixed) drawer.snapTo(DrawerValue.Closed) }
    // Projects chosen while settings or search are open close them: what was chosen is to be seen.
    val chosen: () -> Unit = { if (wideEnough) shell.layers.removeAll { !it.sheet }; scope.launch { drawer.close() } }
    val views = viewsOf(state)
    val add = addAction(state, state.view.shownIn(views))
    SideEffect {
        shell.shortcuts = { key ->
            fun only(layer: Layer) { shell.layers.removeAll { !it.sheet }; shell.open(layer) }
            when (key) {
                Shortcut.Search -> only(Layer.Search)
                Shortcut.Settings -> only(Layer.Settings)
                Shortcut.NewTask -> if (shell.tasker.projectFor(true)?.let(state::mayEdit) == true) shell.open(Layer.QuickAdd)
                Shortcut.Undo -> shell.tasker.undo()
                is Shortcut.View -> views.getOrNull(key.at)?.let {
                    shell.layers.removeAll { l -> !l.sheet }
                    if (!side) { shell.tasker.select(null); shell.tasker.openNote(null) }
                    shell.tasker.setView(it)
                }
            }
        }
    }
    DisposableEffect(Unit) { onDispose { shell.shortcuts = null } }
    // Turned or resized, the width of the part at the side stays while it leaves.
    var wide by remember { mutableIntStateOf(panes.beside) }
    if (panes.beside > 0) wide = panes.beside
    val folding = updateTransition(fixed, "projects")
    val opening = updateTransition(beside != null, "beside")
    val railing = updateTransition(rail, "rail")
    val resizing = folding.currentState != folding.targetState || opening.currentState != opening.targetState || railing.currentState != railing.targetState
    // The last step of the width counts too, and it comes together with the end.
    var settled by remember { mutableStateOf(true) }
    LaunchedEffect(resizing) { if (resizing) settled = false else { delay(200); settled = true } }
    val openProjects: () -> Unit = { if (panes.widths == Widths.Large) shell.tasker.setProjectsFolded(!state.projectsFolded) else scope.launch { drawer.open() } }
    val content: @Composable () -> Unit = {
        SharedTransitionLayout {
            val shared = this
            CompositionLocalProvider(LocalViewed provides viewer?.let { it.images[it.index].key }, LocalResizing provides (resizing || !settled)) {
                Row(Modifier.background(MaterialTheme.colorScheme.surface).then(if (viewer != null) Modifier.clearAndSetSemantics {} else Modifier)) {
                    // With the same spring as the projects, so that both move as one.
                    railing.AnimatedVisibility({ it }, enter = expandHorizontally() + fadeIn(), exit = shrinkHorizontally() + fadeOut()) {
                        Rail(state, views, add, !side && (itemOpen != null || state.note != null), openProjects)
                    }
                    folding.AnimatedVisibility({ it }, enter = expandHorizontally(), exit = shrinkHorizontally()) {
                        PermanentDrawerSheet(Modifier.width(300.dp).pane(stringResource(R.string.projects)), drawerContainerColor = MaterialTheme.colorScheme.surfaceContainerLow, windowInsets = DrawerDefaults.windowInsets.only(WindowInsetsSides.Top)) {
                            // It always stands beside the rail, also while both leave.
                            CompositionLocalProvider(LocalRail provides true) { Drawer(state, chosen) }
                        }
                    }
                    // The rail has taken the inset at the start already.
                    Row(Modifier.weight(1f).then(if (rail) Modifier.consumeWindowInsets(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Start)) else Modifier)) {
                        swipe.scenes.AnimatedContent(Modifier.weight(1f).then(if (rail) Modifier.pane(stringResource(R.string.pane_main)) else Modifier), transitionSpec = { swipeSpec(swipe) }) { scene ->
                            // While a finger holds the page, nothing grows out of a row: the page goes back as a whole.
                            Box(swipe.look(scene)) {
                                CompositionLocalProvider(LocalShared provides shared.takeUnless { swipe.held }, LocalScene provides this@AnimatedContent) {
                                    kept.SaveableStateProvider(scene.toString()) {
                                        when (scene) {
                                            Scene.Main -> Main(state, compact, add, back) { scope.launch { drawer.open() } }
                                            is Scene.Item -> ItemScreen(state, scene.id, false, back)
                                            is Scene.Page -> PageScreen(state, scene.id, false, openProjects.takeIf { board }, back)
                                            is Scene.Over -> Over(state, scene.layer, back)
                                            Scene.Settings -> SettingsPanes(state, page, back)
                                        }
                                    }
                                }
                            }
                        }
                        // Its place is there or not, and in between it slides: the list changes its width once. The layout looks ahead to
                        // the width at the end, so the list would turn to two columns while it still stands in the narrow place.
                        // Swiped away it is out of sight already and gives its place back at once.
                        Box(Modifier.width(if (beside != null || opening.currentState && !swipe.aside) wide.dp else 0.dp)) {
                            opening.AnimatedVisibility({ it }, enter = slideInHorizontally { it }, exit = if (swipe.aside) ExitTransition.None else slideOutHorizontally(tween(200, easing = FastOutLinearInEasing)) { it }) {
                                var last by remember { mutableStateOf(beside) }
                                if (beside != null) last = beside
                                Surface(Modifier.width(wide.dp).fillMaxHeight().then(swipe.side).pane(stringResource(R.string.pane_side)), color = MaterialTheme.colorScheme.surfaceContainerLow) {
                                    AnimatedContent(last, label = "side") { s ->
                                        when (s) {
                                            is Scene.Item -> ItemScreen(state, s.id, true) { shell.tasker.select(null) }
                                            is Scene.Page -> PageScreen(state, s.id, true) { shell.tasker.openNote(null) }
                                            else -> {}
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            AnimatedVisibility(viewer != null, enter = fadeIn(), exit = fadeOut()) {
                val last = remember { mutableStateOf(viewer) }
                if (viewer != null) last.value = viewer
                CompositionLocalProvider(LocalShared provides shared, LocalScene provides this@AnimatedVisibility) {
                    // Composed after the screen underneath, so back closes the picture first.
                    Box(Modifier.backShrink(viewer != null, back)) { last.value?.let { Viewer(state, it, back) } }
                }
            }
        }
    }
    CompositionLocalProvider(LocalRail provides rail) {
        // One drawer for every width, so that nothing below starts over when the window changes.
        ModalNavigationDrawer(
            { ModalDrawerSheet(drawer, windowInsets = if (rail) DrawerDefaults.windowInsets.only(WindowInsetsSides.Top + WindowInsetsSides.Start) else DrawerDefaults.windowInsets) { if (!fixed && !alone) Drawer(state, chosen) } }, drawerState = drawer,
            gesturesEnabled = drawer.isOpen || !alone && panes.widths != Widths.Large && main == Scene.Main && viewer == null && state.view != View.SkillTree, content = content,
            modifier = Modifier.notesPointer(shell),
        )
        Dialogs(state)
    }
}

private fun focusedAt(view: android.view.View): Offset {
    val rect = android.graphics.Rect()
    view.rootView.findFocus()?.getFocusedRect(rect) ?: return Offset.Unspecified
    val here = IntArray(2)
    view.rootView.findFocus().getLocationOnScreen(here)
    return Offset((here[0] + rect.left).toFloat(), (here[1] + rect.bottom).toFloat())
}

private val Layer.ofSettings get() = this == Layer.Settings || this == Layer.About || this is Layer.SettingsPart

/** [page]: what is on top of the layers; null while the screen leaves. Nothing chosen: the profile. */
@Composable
private fun SettingsPanes(state: TaskerState, page: Layer?, back: () -> Unit) {
    var last by remember { mutableStateOf(page) }
    if (page != null) last = page
    val shown = last?.takeIf { it != Layer.Settings } ?: Layer.SettingsPart(Layer.SettingsPart.Part.Profile)
    Row {
        Box(Modifier.width(320.dp)) { SettingsScreen(state, back, shown) }
        // The page starts at its top; the list keeps its place.
        Box(Modifier.weight(1f)) { key(shown) { if (shown is Layer.SettingsPart) SettingsPartScreen(state, shown.part, back.takeIf { shown.behindProfile }) else AboutScreen(null) } }
    }
}

@Composable
private fun Over(state: TaskerState, layer: Layer, back: () -> Unit) = when (layer) {
    Layer.Search -> SearchScreen(state, back)
    Layer.Settings -> SettingsScreen(state, back)
    is Layer.SettingsPart -> SettingsPartScreen(state, layer.part, back)
    Layer.About -> AboutScreen(back)
    Layer.Licences -> LicencesScreen(back)
    is Layer.Graph -> GraphScreen(state, layer.projectId, layer.focusId, back)
    is Layer.DrawingEditor -> DrawingEditor(layer.ownerId, layer.name, back)
    is Layer.GithubKeep -> GithubKeepScreen(state, layer.projectId, back)
    Layer.GithubRestore -> GithubRestoreScreen(state, back)
    else -> {}
}

/* --------------------------------------------------------------- The view */

@Composable
private fun Main(state: TaskerState, menu: Boolean, add: (() -> Unit)?, back: () -> Unit, openDrawer: () -> Unit) {
    val shell = LocalShell.current
    val t = shell.tasker
    val ws = state.ws ?: return
    val views = viewsOf(state)
    val view = state.view.shownIn(views)
    val rail = LocalRail.current
    val project = ws.project(state.scope)
    val scroll = TopAppBarDefaults.enterAlwaysScrollBehavior()
    val more = stringResource(R.string.more)
    val threshold = with(LocalDensity.current) { 8.dp.toPx() }
    val small = remember { ScrolledAway(threshold) }
    // The open folder of the pictures is held here: the bar leads back out of it, and it outlasts a picture opened above.
    var folder by rememberSaveable(state.scope, key = "folder:${state.scope}") { mutableStateOf<String?>(null) }
    // A short view could not scroll the hidden top bar back in.
    LaunchedEffect(view, state.scope) { small.away = false; scroll.state.heightOffset = 0f }
    // The trash is a place of its own, not one more view of the project: its bar says so and leads out of it.
    val bin = view == View.Trash
    val trash = state.trash?.takeIf { bin && it.entries.isNotEmpty() }
    Scaffold(
        topBar = {
            Column(Modifier.background(MaterialTheme.colorScheme.surface)) {
                TopAppBar(
                    title = {
                        if (bin) Row(Modifier.semantics { heading() }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                            Icon(view.icon, null)
                            Text(stringResource(view.label), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        else Row(Modifier.clip(MaterialTheme.shapes.medium).clickable(menu, onClick = openDrawer).padding(horizontal = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                            if (project != null) ProjectMark(project, 14.dp)
                            Text(project?.name ?: stringResource(R.string.all_projects), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    },
                    subtitle = {
                        if (!bin) Text(stringResource(view.label))
                        else state.trash?.let { Text(if (it.entries.isEmpty()) pluralStringResource(R.plurals.trash_days, it.days, it.days) else pluralStringResource(R.plurals.trash_summary, it.entries.size, it.entries.size, it.days), maxLines = 2, overflow = TextOverflow.Ellipsis) }
                    },
                    // The summary of the trash takes two lines on a narrow screen, more with large text.
                    expandedHeight = if (bin && menu) 88.dp * LocalDensity.current.fontScale.coerceAtLeast(1f) else TopAppBarDefaults.TopAppBarExpandedHeight,
                    navigationIcon = {
                        if (bin) IconButton(back) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) }
                        else if (view == View.Images && folder != null) IconButton({ folder = state.folders.find { it.id == folder }?.parentId }) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back)) }
                        else if (menu) IconButton(openDrawer) { Icon(Icons.Rounded.Menu, stringResource(R.string.menu_open)) }
                    },
                    actions = {
                        Fetching(state)
                        Offline(state)
                        if (!bin) SyncRing(state)
                        if (!bin) PeopleHere(state)
                        if (!bin && state.scope != TaskerState.ALL && !state.mayEdit(state.scope)) Small(stringResource(R.string.view_only), Modifier.padding(horizontal = 8.dp))
                        if (state.canUndo) IconButton({ t.undo() }) { Icon(Icons.Rounded.Undo, stringResource(R.string.undo)) }
                        if (trash != null && !menu) EmptyTrashButton(trash, Modifier.padding(horizontal = 8.dp))
                        if (!rail && !bin) IconButton({ shell.open(Layer.Search) }, Modifier.sharedSurface("search")) { Icon(Icons.Rounded.Search, stringResource(R.string.search)) }
                        if (!bin) IconButton({ shell.menu(more) { viewMenu(shell) } }) { Icon(Icons.Rounded.MoreVert, more) }
                    },
                    // In the trash the bar stays: emptying it has to be at hand however far one is down the list.
                    scrollBehavior = scroll.takeUnless { bin },
                )
                if (!bin) FilterChips(state)
            }
        },
        floatingActionButton = {},
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection).nestedScroll(small),
    ) { inner ->
        // The button may stand above the bar: the end of a list has to clear it.
        val padding = PaddingValues(top = inner.calculateTopPadding(), bottom = inner.calculateBottomPadding() + if (rail && state.multi.isEmpty()) 0.dp else 56.dp)
        Box(Modifier.fillMaxSize()) {
            AnimatedContent(view, transitionSpec = {
                val way = if (views.indexOf(targetState) >= views.indexOf(initialState)) 1 else -1
                (slideInHorizontally { way * it / 6 } + fadeIn()) togetherWith (slideOutHorizontally { -way * it / 6 } + fadeOut())
            }, label = "view") { v ->
                when (v) {
                    View.Notes -> Overview(state, padding)
                    View.SkillTree -> SkillTreeView(state, padding)
                    View.Plan -> Plan(state, padding)
                    View.Timeline -> TimelineView(state, padding)
                    View.Design -> DesignBook(state, padding) { id -> ItemScreen(state, id, false, null) }
                    View.Drawings -> Drawings(state, padding)
                    View.Images -> Images(state, padding, folder) { folder = it }
                    View.Archive -> Archive(state, padding)
                    View.Trash -> Trash(state, padding)
                }
            }
            val low = Modifier.align(Alignment.BottomCenter)
            AnimatedContent(state.multi.isNotEmpty(), low, label = "bar") { bulk -> if (bulk) Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(12.dp), Alignment.Center) { BulkBar(state) } else if (bin && menu) { if (trash != null) EmptyTrashButton(trash, Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp)) } else if (!rail) ViewBar(state, view, views, add, small) }
        }
    }
}

/** What the button for new things does, the same in the bar and in the rail; null where nothing can be added. */
@Composable
private fun addAction(state: TaskerState, view: View): (() -> Unit)? {
    val shell = LocalShell.current
    val t = shell.tasker
    val task = t.projectFor(true)?.takeIf(state::mayEdit)
    val page = t.projectFor(false)?.takeIf(state::mayEdit)
    val title = stringResource(R.string.create)
    val newTask = stringResource(R.string.new_task); val newPage = stringResource(R.string.new_page); val newProject = stringResource(R.string.new_project)
    val newCanvas = stringResource(R.string.cv_new)
    if (task == null && page == null) return null
    val into = state.ws?.project(page)
    return {
        // In the plan it is always a task; elsewhere one chooses.
        if (view == View.Plan && task != null || page == null) shell.open(Layer.QuickAdd) else shell.menu(title) {
            listOfNotNull(
                MenuItem.Entry(newTask, { Icon(Icons.Rounded.TaskAlt, null) }) { shell.open(Layer.QuickAdd) }.takeIf { task != null },
                MenuItem.Entry(newPage, { Icon(Icons.Rounded.Description, null) }) { addPage(shell, page!!, null) }.takeIf { into.takesNote(false) },
                MenuItem.Entry(newCanvas, { Icon(Icons.Rounded.Gesture, null) }) { addPage(shell, page!!, null, true) }.takeIf { into.takesNote(true) },
                MenuItem.Entry(newProject, { Icon(Icons.Rounded.CreateNewFolder, null) }) { shell.open(Layer.NewProject(null)) }.takeIf { state.account != null },
            )
        }
    }
}

private val MAIN_VIEWS = setOf(View.Notes, View.Plan, View.Timeline, View.Design)

/**
 * The tabs of the desktop as a floating bar, with the button for new things above it. Scrolled down, the button gets
 * small, drops to the level of the bar and is then pulled in beside it, the two centred together.
 */
@Composable
private fun ViewBar(state: TaskerState, view: View, views: List<View>, onAdd: (() -> Unit)?, small: ScrolledAway) {
    val shell = LocalShell.current
    val t = shell.tasker
    val title = stringResource(R.string.create)
    val adds = onAdd != null
    val add: @Composable (Modifier) -> Unit = { at -> FloatingActionButton({ onAdd?.invoke() }, at) { Icon(Icons.Rounded.Add, title) } }
    // One clock for both moves, so that scrolling back halfway through runs the same way back. The bar widens only once the button is out of its way.
    val way by animateFloatAsState(if (small.away) 1f else 0f, if (rememberReducedMotion()) snap() else tween(480, easing = LinearEasing), label = "add")
    val drop = FastOutSlowInEasing.transform((way / .55f).coerceAtMost(1f))
    val pull = FastOutSlowInEasing.transform(((way - .45f) / .55f).coerceAtLeast(0f))
    Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 8.dp)) {
        BoxWithConstraints(Modifier.fillMaxWidth().align(Alignment.BottomCenter), Alignment.BottomCenter) {
            // Four views and "More" on a phone; everything where there is room, or when there are not more than five.
            val main = if (views.size <= 5 || maxWidth >= 520.dp) views else views.filter { it in MAIN_VIEWS }
            val rest = if (main.size == views.size) emptyList() else views - main.toSet() + listOfNotNull(View.Trash.takeIf { state.file == null })
            // A view from "More" that is open takes over the last slot, so the bar always says where one is.
            val more = NavTab(stringResource(if (view in rest) view.label else R.string.nav_more), if (view in rest) view.icon else Icons.Rounded.MoreHoriz)
            val moreTitle = stringResource(R.string.nav_more)
            NavBar(main.map { NavTab(stringResource(it.label), it.icon) } + listOfNotNull(more.takeIf { rest.isNotEmpty() }), if (view in rest) main.size else main.indexOf(view), small.away || adds && way > .3f, {
                small.away = false
                if (it < main.size) t.setView(main[it])
                else shell.menu(moreTitle) { rest.map { v -> MenuItem.Entry(stringResource(v.label), { Icon(v.icon, null) }, check = v == view) { t.setView(v) } } }
            }, Modifier.fillMaxWidth().offset(x = if (adds) -(ADD_SMALL + ADD_GAP) / 2 * pull else 0.dp))
            if (adds) {
                val beside = (maxWidth - smallBarWidth(main.size + if (rest.isEmpty()) 0 else 1) - ADD_GAP - ADD_SMALL) / 2
                add(Modifier.align(Alignment.BottomEnd).padding(end = lerp(4.dp, beside.coerceAtLeast(0.dp), pull), bottom = lerp(80.dp, 6.dp, drop)).size(lerp(56.dp, ADD_SMALL, drop)))
            }
        }
    }
}

private val ADD_SMALL = 48.dp
private val ADD_GAP = 8.dp

@Composable
private fun viewMenu(shell: Shell): List<MenuItem> {
    val state by shell.tasker.state.collectAsState()
    val t = shell.tasker
    val ws = state.ws ?: return emptyList()
    val done = remember(ws, state.projectIds) { doneCandidates(ws, state.projectIds.filter(state::mayEdit)).count }
    val text = pluralStringResource(R.plurals.archive_finished, done, done)
    return listOfNotNull(
        MenuItem.Entry(stringResource(if (state.planLayout == Layout.List) R.string.as_cards else R.string.as_list), { Icon(if (state.planLayout == Layout.List) Icons.Rounded.GridView else Icons.Rounded.ViewList, null) }) { t.setLayout(if (state.planLayout == Layout.List) Layout.Cards else Layout.List) }.takeIf { state.view == View.Plan },
        MenuItem.Entry(stringResource(if (state.hideDone) R.string.show_finished else R.string.hide_finished), { Icon(if (state.hideDone) Icons.Rounded.Visibility else Icons.Rounded.VisibilityOff, null) }) { t.setHideDone(!state.hideDone) }.takeIf { state.view == View.Plan },
        MenuItem.Entry(text, { Icon(Icons.Rounded.Inventory2, null) }) { t.archiveDone() }.takeIf { done > 0 },
        state.scope.takeIf { it != TaskerState.ALL }?.let { id -> MenuItem.Entry(stringResource(R.string.dependencies), { Icon(Icons.Rounded.AccountTree, null) }) { shell.open(Layer.Graph(id, null)) } },
        state.ws?.project(state.scope)?.let { p -> MenuItem.Entry(p.name, { ProjectMark(p, 24.dp) }, sub = { projectMenu(shell, p.id) }) },
        MenuItem.Entry(stringResource(R.string.settings), { Icon(Icons.Rounded.Settings, null) }) { shell.open(Layer.Settings) },
        MenuItem.Entry(stringResource(R.string.to_my_projects), { Icon(Icons.Rounded.Home, null) }) { t.closeFile() }.takeIf { state.file != null },
    )
}

@Composable
private fun FilterChips(state: TaskerState) {
    val t = LocalShell.current.tasker
    val f = state.filter
    AnimatedVisibility(f.any && state.view != View.Notes) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
            @Composable fun chip(name: String, off: OutlineFilter) = InputChip(true, { t.setFilter(off) }, { Text(name) }, trailingIcon = { Icon(Icons.Rounded.Close, stringResource(R.string.remove_filter, name), Modifier.size(18.dp)) })
            f.status?.let { chip(stringResource(it.label), f.copy(status = null)) }
            f.markId?.let { id -> state.ws?.mark(id)?.let { chip("${it.emoji} ${it.name}", f.copy(markId = null)) } }
            f.tag?.let { chip("#$it", f.copy(tag = null)) }
        }
    }
}

/** What shows is the copy until the server has answered. A quick answer shows nothing, so that it does not flicker. */
@Composable
private fun Fetching(state: TaskerState) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(state.fetching) { if (state.fetching) delay(300); shown = state.fetching }
    val hint = stringResource(R.string.fetching)
    AnimatedVisibility(shown) {
        CircularProgressIndicator(Modifier.padding(8.dp).size(20.dp).semantics { contentDescription = hint }, strokeWidth = 2.5.dp)
    }
}

/** Only after three seconds: a short gap is nothing one needs to know about. What waits shows even if changes of others still arrive. */
@Composable
private fun Offline(state: TaskerState) {
    var shown by remember { mutableStateOf(false) }
    val fine = state.live && state.waiting == 0
    LaunchedEffect(fine) { if (fine) shown = false else { delay(3000); shown = true } }
    val hint = listOfNotNull(
        if (state.live) null else stringResource(R.string.offline_hint),
        if (state.waiting == 0) null else pluralStringResource(R.plurals.waiting_n, state.waiting, state.waiting),
    ).joinToString(" ")
    AnimatedVisibility(shown) {
        Row(Modifier.padding(8.dp).clearAndSetSemantics { contentDescription = hint }, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            Icon(Icons.Rounded.CloudOff, null, tint = MaterialTheme.colorScheme.error)
            if (state.waiting > 0) Text("${state.waiting}", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelLarge)
        }
    }
}

/* ------------------------------------------------- Before there is anything */

@Composable
private fun Waiting(state: TaskerState) {
    val t = LocalShell.current.tasker
    Surface(Modifier.fillMaxSize()) {
        Box(contentAlignment = Alignment.Center) {
            when {
                state.error == null -> ContainedLoadingIndicator()
                state.file != null -> EmptyState(Icons.Rounded.Lock, stringResource(R.string.closed_title), state.account?.let { stringResource(R.string.closed_account, it.email) } ?: stringResource(R.string.closed_guest)) { Button({ t.closeFile() }) { Text(stringResource(R.string.to_my_projects)) } }
                else -> EmptyState(Icons.Rounded.CloudOff, stringResource(R.string.load_failed), state.error) { Button({ t.reload() }) { Text(stringResource(R.string.try_again)) }; TextButton(rememberSignOut(state)) { Text(stringResource(R.string.sign_out)) } }
            }
        }
    }
}

@Composable
private fun FirstProject(state: TaskerState) = Column(Modifier.fillMaxSize().safeDrawingPadding().atMost(480.dp).padding(24.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically)) {
    val t = LocalShell.current.tasker
    TaskerMark(Modifier.size(56.dp))
    Text(stringResource(R.string.first_project), style = MaterialTheme.typography.displaySmall)
    Text(stringResource(R.string.first_project_lead), color = MaterialTheme.colorScheme.onSurfaceVariant)
    NewProjectForm(null) {}
    GithubRestoreButton(state)
    if (state.account?.local == true) TextButton({ t.forgetServer() }) { Text(stringResource(R.string.on_device_leave)) }
    else {
        Small(stringResource(R.string.signed_in_as, state.account?.email.orEmpty()))
        TextButton(rememberSignOut(state)) { Text(stringResource(R.string.sign_out)) }
    }
    Dialogs(state)
}

/* ------------------------------------------------------ What lies above all */

@Composable
private fun Dialogs(state: TaskerState) {
    val shell = LocalShell.current
    for (l in shell.layers.filter { it.sheet }) when (l) {
        Layer.QuickAdd -> QuickAdd(state) { shell.close(l) }
        is Layer.Share -> ShareSheet(state, l.id) { shell.close(l) }
        is Layer.Marks -> MarksSheet(state, l.projectId) { shell.close(l) }
        is Layer.NewProject -> NewProject(state, l.parentId) { shell.close(l) }
        Layer.GithubState -> GithubStateSheet(state) { shell.close(l) }
        else -> {}
    }
    val view = LocalView.current
    shell.menu?.let { spec ->
        key(spec) {
            // Asked for with a key, it opens at what has the focus.
            val at = remember { if (shell.byKey) focusedAt(view) else shell.point }
            MenuSheet(spec, at) { if (shell.menu == spec) shell.menu = null }
        }
    }
    shell.prompt?.let { PromptDialog(it) { shell.prompt = null } }
    shell.confirm?.let { c ->
        AlertDialog({ shell.confirm = null }, { TextButton({ shell.confirm = null; c.onDone() }) { Text(c.action, color = MaterialTheme.colorScheme.error) } }, Modifier.dialogBack { shell.confirm = null }, dismissButton = { TextButton({ shell.confirm = null }) { Text(stringResource(R.string.cancel)) } }, title = { Text(c.title) }, text = { Text(c.text) })
    }
    ClashSheet(state)
    Notices(state)
}

@Composable
private fun PromptDialog(p: Prompt, onClose: () -> Unit) {
    var text by remember(p) { mutableStateOf(androidx.compose.ui.text.input.TextFieldValue(p.value, androidx.compose.ui.text.TextRange(0, p.value.length))) }
    val focus = remember { androidx.compose.ui.focus.FocusRequester() }
    LaunchedEffect(p) { focus.requestFocus() }
    val done = { if (text.text.isNotBlank()) { onClose(); p.onDone(text.text.trim()) } }
    AlertDialog(onClose, { TextButton(done, enabled = text.text.isNotBlank()) { Text(p.action) } }, Modifier.dialogBack(onClose), dismissButton = { TextButton(onClose) { Text(stringResource(R.string.cancel)) } }, title = { Text(p.title) }, text = {
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().focusRequester(focus), placeholder = { Text(p.placeholder) }, shape = MaterialTheme.shapes.medium, singleLine = true, keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Done), keyboardActions = androidx.compose.foundation.text.KeyboardActions { done() })
    })
}

@Composable
private fun Notices(state: TaskerState) {
    val shell = LocalShell.current
    val res = LocalResources.current
    val host = remember { SnackbarHostState() }
    val undo = stringResource(R.string.undo); val show = stringResource(R.string.show); val copyIt = stringResource(R.string.clash_copy_other)
    val copy = rememberCopy()
    LaunchedEffect(state.notice?.at) {
        val n = state.notice ?: return@LaunchedEffect
        val r = host.showSnackbar(res.notice(n), if (n.undo) undo else if (n.link != null) show else if (n.copy != null) copyIt else null, true, SnackbarDuration.Short)
        if (r == SnackbarResult.ActionPerformed) { if (n.undo) shell.tasker.undo() else n.copy?.let(copy) ?: n.link?.let(shell.tasker::reveal) }
        shell.tasker.dismissNotice()
    }
    LaunchedEffect(shell.failure) { shell.failure?.let { host.showSnackbar(if (it.status == 0) res.getString(R.string.notice_no_connection) else it.message ?: res.getString(R.string.load_failed)); shell.failed(null) } }
    Box(Modifier.fillMaxSize().navigationBarsPadding().imePadding().padding(bottom = barRoom(76.dp)), Alignment.BottomCenter) { Column(horizontalAlignment = Alignment.CenterHorizontally) { ClashReminder(state); SnackbarHost(host) } }
}
