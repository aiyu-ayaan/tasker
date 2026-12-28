package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.logic.named
import com.aiyu.tasker.engine.logic.withSubProjects
import com.aiyu.tasker.engine.logic.Workspace
import com.aiyu.tasker.engine.model.*

/** Survives restarts; the app keeps it in private preferences. */
interface Storage {
    fun get(key: String): String?
    fun put(key: String, value: String?)
    /** Seals something small with a key the system keeps and never hands out; `null` if it cannot. */
    fun shut(data: ByteArray): ByteArray? = null
    fun open(data: ByteArray): ByteArray? = null
}

/** How far one has come: which server, signed in or not. */
sealed interface Phase {
    data object Starting : Phase
    /** No server has been chosen yet. */
    data object NoServer : Phase
    /**
     * [ended]: not by one's own doing, the session was over. [providers]: where else one can sign in.
     * [pending]: done there, and now it has to be known whose that is. [failed]: why coming back from there did not work.
     */
    data class SignedOut(
        val server: String, val signUpOpen: Boolean, val email: String = "", val ended: Boolean = false,
        val providers: List<String> = emptyList(), val pending: PendingSignIn? = null, val failed: String? = null,
    ) : Phase
    /** Signed in, or looking at something shared by link (`TaskerState.file`). */
    data class Open(val server: String) : Phase
    /** The server does not answer. */
    data class Unreachable(val server: String, val reason: String) : Phase
}

/** The tabs of a project, as on the desktop. */
enum class View { Notes, SkillTree, Plan, Timeline, Design, Drawings, Images, Archive, Trash }

enum class Layout { List, Cards }

/** `null` does not restrict. */
data class OutlineFilter(val tag: String? = null, val markId: String? = null, val status: Status? = null) {
    val any: Boolean get() = tag != null || markId != null || status != null
}

/**
 * A short message at the bottom. The words are the app's: it has one string per [Text].
 * Plurals: the count is an `Int` among `args`.
 */
data class Notice(
    val text: Text,
    val args: List<Any> = emptyList(),
    /** Offers to undo. */
    val undo: Boolean = false,
    /** Leads to this task, milestone, release, project or page. */
    val link: String? = null,
    /** Offers to copy this. */
    val copy: String? = null,
    /** Two equal messages in a row are still two. */
    val at: Long = System.nanoTime(),
) {
    enum class Text {
        /** arg: what the server said. */
        Failed,
        NoConnection,
        /** Sent as soon as there is a connection. */
        Waiting,
        /** The server refused it, so it is as before. args: title or number, what the server said. */
        TakenBack, TakenBackMany,
        /** A question about two versions is answered. */
        Decided,
        NothingToUndo, Undone, UndoStale, Stale, StaleReloaded,
        /** Also as the second arg of [TakenBack]. */
        SameElsewhere,
        ProjectCreated, ProjectRenamed, LastProject, ProjectTrashed, ProjectDestroyed,
        TaskCreated, SubtasksCreated, Moved, MovedTo, NowUnsorted, NoTaskAbove, AlreadyTop, AlreadyUnsorted, OtherProject,
        Archived, ArchivedMany, NothingToArchive, Restored, Duplicated, NowMilestone, NowTask, ReleaseCreated,
        MilestoneOpen, MilestoneProgress, MilestoneDone,
        Trashed, TrashedMany, TrashedMilestone, TrashedRelease, GroupDeleted, Destroyed, DestroyedMany, TrashRestored,
        BulkStatus, BulkPrio, BulkMark, BulkMarkRemoved, BulkTagAdded, BulkTagRemoved, Grouped, TasksSelected,
        DependencySet, DependencyRemoved, OutOfRelease,
        ImageAdded, ImagesTrashed, ImagesRestored, ImagesDestroyed, FolderCreated, FolderDeleted, ImagesMoved, ImagesCopied,
        CoverSet, CoverRemoved,
        SectionsCreated, SectionMoved, TermAdded, TermExists,
        DrawingDeleted, GodotSent, Left, SettingsFailed, AccountConnected, AgentAsks,
    }
}

/** Where one was: what `Tasker.back` leads to again. */
data class Spot(val view: View, val scope: String, val note: String?, val selected: String?)

data class TaskerState(
    val phase: Phase = Phase.Starting,
    val account: Account? = null,
    /** `null` until somebody asked (`Tasker.loadConnections`), or if the server does not know them. */
    val connections: Connections? = null,
    /** `null` without an account, or if the server does not know it. */
    val github: Github? = null,
    /** `null` without an account, or if the server does not know them. */
    val agents: AgentSettings? = null,
    /** Opened by its link: the id of the one project or page shown. */
    val file: String? = null,
    val boot: Bootstrap? = null,
    val ws: Workspace? = null,
    val settings: Settings = Settings(),
    val loading: Boolean = false,
    /** The server is being asked who this is; what shows meanwhile is the copy. */
    val connecting: Boolean = false,
    val error: String? = null,
    /** A project, or `all`. */
    val scope: String = ALL,
    /** Where new things go while all projects are shown. */
    val lastProject: String? = null,
    val view: View = View.Notes,
    val filter: OutlineFilter = OutlineFilter(),
    /** The task, milestone or release the inspector shows. */
    val selected: String? = null,
    /** The open page. */
    val note: String? = null,
    /** The places one came through by following links, the last one at the end. */
    val trail: List<Spot> = emptyList(),
    val planLayout: Layout = Layout.List,
    val hideDone: Boolean = false,
    /** On a wide screen: the projects were folded away. */
    val projectsFolded: Boolean = false,
    val collapsed: Map<String, Boolean> = emptyMap(),
    val multi: Set<String> = emptySet(),
    val canUndo: Boolean = false,
    val notice: Notice? = null,
    /** Versions that do not fit together, one question after the other. */
    val clashes: List<Clash> = emptyList(),
    /** The questions were put off; they stay until they are answered. */
    val clashesLater: Boolean = false,
    val archive: ArchivePage? = null,
    val archiveQuery: String = "",
    val trash: TrashList? = null,
    val images: List<ImageEntry>? = null,
    val folders: List<ImageFolder> = emptyList(),
    /** Who can open a project, as far as somebody asked (`Tasker.loadPeople`). */
    val people: Map<String, List<Member>> = emptyMap(),
    /** Changes of others arrive right now. */
    val live: Boolean = false,
    /** What the server does not have yet: changes, and pages written in. */
    val waiting: Int = 0,
    /** Encrypted projects this device has no key for. */
    val locked: Set<String> = emptySet(),
    /** Tasks being reworked in Godot, with the state (sent, accepted, working, done, failed) and what it says. */
    val refines: Map<String, Pair<String, String?>> = emptyMap(),
) {
    /** The projects in view: all, or the chosen one with its sub-projects. */
    val projectIds: List<String>
        get() = if (scope == ALL) ws?.projects.orEmpty().map { it.id } else withSubProjects(ws?.projects.orEmpty(), scope)

    /** The pages under the names they are shown with; `boot.notes` has them as stored. */
    val pages: List<Note> by lazy { named(boot?.notes.orEmpty(), settings.headingTitles) }

    /** Whether the phone should ask in the background for copies to be sent. `null`: not known yet, so leave it as it is. */
    val dueWanted: Boolean?
        get() = when {
            phase is Phase.SignedOut || phase is Phase.NoServer -> false
            phase !is Phase.Open -> null
            account == null -> false
            else -> github?.let { g -> g.on && g.syncs.any { it.send.mode != "manual" } }
        }

    val spot: Spot get() = Spot(view, scope, note, selected)

    /** Made here and not at the server yet: it has no number and no room to write in together. */
    fun unsent(id: String): Boolean = boot?.let { b -> KINDS.values.any { it.find(b, id)?.version == 0 } } == true

    fun inView(projectId: String?): Boolean = scope == ALL || projectId in projectIds

    /** Nothing to show yet, and an answer is on its way: the time of the splash screen. */
    val starting: Boolean
        get() = phase is Phase.Starting || phase is Phase.Open && boot == null && error == null

    /** What shows may be older than what the server has: an answer is on its way. */
    val fetching: Boolean get() = connecting || loading

    fun role(projectId: String?): String = boot?.access?.get(projectId)?.role ?: "view"
    fun mayEdit(projectId: String?): Boolean = role(projectId) != "view"
    fun owns(projectId: String?): Boolean = role(projectId) == "owner"

    companion object {
        const val ALL = "all"
    }
}
