package com.aiyu.tasker.ui

import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.ui.unit.IntOffset
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.ui.geometry.Offset
import com.aiyu.tasker.engine.logic.Shortcut
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.ui.parts.MenuItem
import com.aiyu.tasker.ui.parts.MenuSpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** What lies above the current view. The engine knows the view, the open page and the selected task; these it does not. */
sealed interface Layer {
    data object Search : Layer
    data object Settings : Layer
    data object About : Layer
    data object Licences : Layer
    /** One entry of the settings, with its options. */
    data class SettingsPart(val part: Part) : Layer {
        /** Reached through the profile, and back leads there. */
        val behindProfile get() = part == Part.EditProfile || part == Part.Connected || part == Part.Password
        enum class Part { Profile, EditProfile, Connected, Password, Appearance, Language, Tokens, Github, Import, Usage, Server, Updates }
    }
    /** The dependency board of a project, showing what hangs together with [focusId]. */
    data class Graph(val projectId: String, val focusId: String?) : Layer
    data class Viewer(val images: List<Picture>, val index: Int) : Layer
    /** The drawings of a task or milestone, on the web app of the server. */
    data class DrawingEditor(val ownerId: String, val name: String) : Layer
    /** Keeping a project on GitHub, and bringing one back from there. */
    data class GithubKeep(val projectId: String) : Layer
    data object GithubRestore : Layer
    /** These are sheets over whatever is there. */
    data object QuickAdd : Layer
    data class Share(val id: String) : Layer
    data class Marks(val projectId: String) : Layer
    data class NewProject(val parentId: String?) : Layer
    /** What the sync with GitHub is doing. */
    data object GithubState : Layer

    val sheet: Boolean get() = this is QuickAdd || this is Share || this is Marks || this is NewProject || this is GithubState
}

/** A picture to look at in full. [key] ties it to the one that was tapped. */
data class Picture(val url: String, val title: String, val key: String, val id: String? = null)

/** Asks for one line of text. */
data class Prompt(val title: String, val value: String = "", val placeholder: String = "", val action: String, val onDone: (String) -> Unit)

/** Text that another app shared with this one. */
data class Shared(val text: String, val title: String)

/** Asks before something that cannot be undone. */
data class Confirm(val title: String, val text: String, val action: String, val onDone: () -> Unit)

/** The surface around the engine: actions for the screens, and what they put on top of each other. */
@Stable
class Shell(val tasker: Tasker) {
    /** For what a menu starts: it goes on when the menu is closed. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    /** What went wrong while something new was made; shown like a notice of the engine. */
    var failure by mutableStateOf<ApiException?>(null)
        private set
    fun failed(e: ApiException?) { failure = e }

    /** What the AI is being asked, and what it answers. */
    val ai = AiQuestions(scope)

    val layers = mutableStateListOf<Layer>()
    /** Where one had scrolled to in a task or page: it stays when that moves between the side and the whole screen. */
    val scrolls = mutableMapOf<String, ScrollState>()
    val lists = mutableMapOf<String, LazyListState>()
    var menu by mutableStateOf<MenuSpec?>(null)
    /** Where the screen was last touched or clicked, and whether a key came after it: a menu opens there. */
    var point = Offset.Unspecified
    var byKey = false
    /** What Ctrl and a key do; set by the screen that is up. */
    var shortcuts: ((Shortcut) -> Unit)? = null
    /** What is half written in a form that moves between layouts; [owner] is the layer the form belongs to. */
    val drafts = mutableMapOf<Pair<Any, String>, MutableState<Any?>>()
    @Suppress("UNCHECKED_CAST")
    fun <T> draft(owner: Any, name: String, first: T): MutableState<T> = drafts.getOrPut(owner to name) { mutableStateOf(first) } as MutableState<T>
    var prompt by mutableStateOf<Prompt?>(null)
    var confirm by mutableStateOf<Confirm?>(null)
    /** Waits here until somebody is signed in and there is something to save it in. */
    var shared by mutableStateOf<Shared?>(null)
    /** The person whose place in the open text is to come into view, by `Person.id`. */
    var jump by mutableStateOf<Int?>(null)

    fun open(layer: Layer) { if (layers.lastOrNull() != layer) layers.add(layer) }
    fun close(layer: Layer? = layers.lastOrNull()) { layers.remove(layer) }
    fun menu(title: String, items: @Composable () -> List<MenuItem>) { menu = MenuSpec(title, items) }
}

val LocalShell = staticCompositionLocalOf<Shell> { error("no shell") }

@OptIn(ExperimentalSharedTransitionApi::class)
val LocalShared = compositionLocalOf<SharedTransitionScope?> { null }
val LocalScene = compositionLocalOf<AnimatedVisibilityScope?> { null }

/** A pane is opening or closing, so that what stands beside it changes its width with every frame. */
val LocalResizing = compositionLocalOf { false }

/** For `animateItem`. Rows that get taller with a narrower list must not come from their old places: they would lie over each other. */
@Composable
fun moves(): FiniteAnimationSpec<IntOffset>? = if (LocalResizing.current) null else spring(stiffness = Spring.StiffnessMediumLow, visibilityThreshold = IntOffset.VisibilityThreshold)
/** [Picture.key] of the picture that is open in full. */
val LocalViewed = compositionLocalOf<String?> { null }

/** The surface grows from here into the screen that has the same [key], and back. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Modifier.sharedSurface(key: Any): Modifier {
    val shared = LocalShared.current ?: return this
    val scene = LocalScene.current ?: return this
    return with(shared) { this@sharedSurface.sharedBounds(rememberSharedContentState(key), scene) }
}

/** The same thing in both places: the mark, a title, a picture. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Modifier.sharedThing(key: Any): Modifier {
    val shared = LocalShared.current ?: return this
    val scene = LocalScene.current ?: return this
    return with(shared) { this@sharedThing.sharedElement(rememberSharedContentState(key), scene) }
}

/** A picture that stays where it is while it is looked at in full above: it leaves its place to the large one. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Modifier.sharedPicture(key: String): Modifier {
    val shared = LocalShared.current ?: return this
    val viewed = LocalViewed.current
    return with(shared) { this@sharedPicture.sharedElementWithCallerManagedVisibility(rememberSharedContentState(key), viewed != key) }
}
