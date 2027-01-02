package com.aiyu.tasker.engine.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive

/** The same shapes as `src/shared/model.ts` and `src/client/api.ts`. */

/** What is stored on a task. */
@Serializable
enum class SetStatus {
    @SerialName("open") Open,
    @SerialName("ready") Ready,
    @SerialName("progress") Progress,
    @SerialName("done") Done,
}

/** What is shown: an open question or a blocked note in the text comes before the stored status. */
enum class Status { Open, Ready, Progress, Done, Unclear, Blocked }

fun SetStatus.shown(): Status = when (this) {
    SetStatus.Open -> Status.Open
    SetStatus.Ready -> Status.Ready
    SetStatus.Progress -> Status.Progress
    SetStatus.Done -> Status.Done
}

@Serializable
enum class Maturity {
    @SerialName("idee") Idea,
    @SerialName("entwurf") Draft,
    @SerialName("fest") Settled,
    @SerialName("verworfen") Discarded,
}

@Serializable
enum class ProjectMode {
    @SerialName("both") Both,
    @SerialName("tasks") Tasks,
    @SerialName("notes") Notes,
}

/** What new pages of a project are offered as. */
@Serializable
enum class NoteTypes {
    @SerialName("both") Both,
    @SerialName("page") Page,
    @SerialName("canvas") Canvas,
}

/** What can be changed through `/api/kind/<kind>/<id>`. */
sealed interface Entity {
    val id: String
    val version: Int
}

/** What dependencies lead to, and what the inspector shows. */
sealed interface Item : Entity {
    val ref: Int
    val projectId: String
    val title: String
    val desc: String
    val status: SetStatus
    val deps: List<String>
    val archivedAt: String?
}

/** An icon of the search: `name` like `mdi:home`, and its drawing. */
@Serializable
data class FoundIcon(val name: String, val svg: String)

@Serializable
data class Project(
    override val id: String,
    override val version: Int = 1,
    val name: String = "",
    val color: String = "#2f7d4f",
    /** One emoji, or empty: then the dot in its colour stands for it. */
    val icon: String = "",
    /** A picture of its gallery shown as the icon; the emoji or dot stands in while it cannot be seen. */
    val iconImageId: String? = null,
    val order: Double = 0.0,
    val coverImageId: String? = null,
    val labelCovers: Map<String, String> = emptyMap(),
    val mode: ProjectMode = ProjectMode.Both,
    val noteTypes: NoteTypes = NoteTypes.Both,
    val parentId: String? = null,
) : Entity

@Serializable
data class Mark(
    override val id: String,
    override val version: Int = 1,
    val projectId: String,
    val emoji: String = "",
    val name: String = "",
    val order: Double = 0.0,
    val coverImageId: String? = null,
) : Entity

@Serializable
data class Group(
    override val id: String,
    override val version: Int = 1,
    val projectId: String,
    val title: String = "",
    val order: Double = 0.0,
    /** `sidequest` or null. */
    val kind: String? = null,
) : Entity

@Serializable
data class Release(
    override val id: String,
    override val version: Int = 1,
    val projectId: String,
    val name: String = "",
    val title: String = "",
    val desc: String = "",
    val order: Double = 0.0,
    val readyPlanned: String? = null,
    val archivedAt: String? = null,
    val archivedMilestones: List<ArchivedMember> = emptyList(),
    val archivedBonus: Int = 0,
) : Entity

@Serializable
data class ArchivedMember(
    val id: String,
    val ref: Int = 0,
    val title: String = "",
    val done: Int = 0,
    val total: Int = 0,
    val deps: List<String> = emptyList(),
    val dependents: List<String> = emptyList(),
    val inherited: Boolean = false,
    val startDate: String? = null,
    val endDate: String? = null,
)

/** A channel a release is published through. */
@Serializable
data class ReleaseStage(
    override val id: String,
    override val version: Int = 1,
    val releaseId: String,
    val name: String = "",
    val order: Double = 0.0,
    val doneAt: String? = null,
) : Entity

/** A heading in the changelog. */
@Serializable
data class ReleaseHeading(
    override val id: String,
    override val version: Int = 1,
    val releaseId: String,
    val title: String = "",
    val order: Double = 0.0,
) : Entity

@Serializable
data class EndChange(val at: String, val from: String? = null, val to: String? = null)

@Serializable
data class Milestone(
    override val id: String,
    override val ref: Int = 0,
    override val version: Int = 1,
    override val projectId: String,
    val releaseId: String? = null,
    override val title: String = "",
    override val desc: String = "",
    val planned: Boolean = false,
    override val status: SetStatus = SetStatus.Open,
    val order: Double = 0.0,
    val qorder: Double = 0.0,
    val startDate: String? = null,
    val endDate: String? = null,
    val endAuto: Boolean = false,
    val doneAt: String? = null,
    val endChanges: List<EndChange> = emptyList(),
    override val archivedAt: String? = null,
    override val deps: List<String> = emptyList(),
) : Item

@Serializable
data class Task(
    override val id: String,
    override val ref: Int = 0,
    override val version: Int = 1,
    override val projectId: String,
    val parentId: String? = null,
    val milestoneId: String? = null,
    val groupId: String? = null,
    val doc: Boolean = false,
    override val title: String = "",
    override val desc: String = "",
    /** 0 none, 1 high, 2 medium, 3 low. */
    val prio: Int = 0,
    override val status: SetStatus = SetStatus.Open,
    val doneAt: String? = null,
    val order: Double = 0.0,
    val markId: String? = null,
    val coverImageId: String? = null,
    val playOrder: Double = 0.0,
    val upNext: Boolean = false,
    val changelog: String = "",
    val changelogSkip: Boolean = false,
    val changelogOrder: Double = 0.0,
    val releasedIn: String? = null,
    val releaseId: String? = null,
    override val archivedAt: String? = null,
    val tags: List<String> = emptyList(),
    override val deps: List<String> = emptyList(),
    val maturity: Maturity? = null,
    val sectionId: String? = null,
    val pillars: List<String> = emptyList(),
) : Item

@Serializable
data class Pillar(
    override val id: String,
    override val version: Int = 1,
    val projectId: String,
    val name: String = "",
    val desc: String = "",
    val order: Double = 0.0,
) : Entity

@Serializable
data class Term(
    override val id: String,
    override val version: Int = 1,
    val projectId: String,
    val term: String = "",
    val desc: String = "",
) : Entity

/** `type`: text, number, image or task. */
@Serializable
data class CatalogColumn(val id: String, val name: String = "", val type: String = "text")

@Serializable
data class CatalogRow(val id: String, val cells: Map<String, JsonPrimitive> = emptyMap())

@Serializable
data class Catalog(
    override val id: String,
    override val version: Int = 1,
    val projectId: String,
    val name: String = "",
    val columns: List<CatalogColumn> = emptyList(),
    val rows: List<CatalogRow> = emptyList(),
    /** `table` or `cards`. */
    val view: String = "table",
) : Entity

@Serializable
data class Note(
    override val id: String,
    override val version: Int = 1,
    val projectId: String,
    val parentId: String? = null,
    /** `page` or `canvas`. The text of a canvas is only the words on it, and cannot be written. */
    val type: String = "page",
    /** What it does for its reader, see `PageJobs.kt`; empty for nothing yet. */
    val job: String = "",
    val icon: String = "",
    val title: String = "",
    val desc: String = "",
    val order: Double = 0.0,
    val updatedAt: String = "",
) : Entity {
    val isCanvas: Boolean get() = type == "canvas"
}

@Serializable
data class Settings(
    val velocity: Int = 8,
    /** `system`, `light` or `dark`. */
    val theme: String = "system",
    /** `jetbrains`, `plex`, `grotesk`, `literata` or `system`. */
    val font: String = "jetbrains",
    val imageMaxKb: Int = 500,
    val imageMaxEdge: Int = 2560,
    val designImageFolder: String = "GDD",
    val coverImageFolder: String = "",
    /** A page without a name of its own goes by its first heading. */
    val headingTitles: Boolean = true,
)

/* ------------------------------------------------------------ What the server answers */

@Serializable
data class Account(
    val id: String,
    val email: String,
    val name: String = "",
    val avatar: String = "",
    val admin: Boolean = false,
    /** The server runs for one person alone, without accounts and sharing. */
    val local: Boolean = false,
)

/** `src/shared/profile.ts`: the numbers on one's profile. Days are `YYYY-MM-DD` where the person is. */
@Serializable
data class Profile(
    val since: String,
    val today: String,
    val projects: Projects = Projects(),
    val pages: Int = 0,
    val canvases: Int = 0,
    val tasks: Tasks = Tasks(),
    /** What the person finished, in every project; [tasks] are all in the own projects. */
    val finished: Int = 0,
    /** What the person finished and made in the last 53 weeks. */
    val mix: Mix = Mix(),
    val milestones: Milestones = Milestones(),
    val week: Int = 0,
    val month: Int = 0,
    val streak: Streak = Streak(),
    val days: List<Day> = emptyList(),
    val busiest: List<Busy> = emptyList(),
) {
    @Serializable data class Mix(val tasks: Int = 0, val milestones: Int = 0, val pages: Int = 0, val canvases: Int = 0)
    @Serializable data class Projects(val own: Int = 0, val shared: Int = 0)
    @Serializable data class Tasks(val open: Int = 0, val ready: Int = 0, val progress: Int = 0, val done: Int = 0)
    @Serializable data class Milestones(val active: Int = 0, val done: Int = 0)
    @Serializable data class Streak(val now: Int = 0, val best: Int = 0)
    @Serializable data class Day(val day: String, val n: Int)
    @Serializable data class Busy(val id: String, val done: Int, val open: Int)
}

/** An avatar that begins like this is the address of a picture, anything else is an emoji. As in `src/shared/avatar.ts`. */
const val AVATARS = "/api/avatars/"
fun isPicture(avatar: String): Boolean = avatar.startsWith(AVATARS)

/** An account elsewhere one can sign in with. [picture]: it has one to take over. */
@Serializable
data class Connection(val provider: String, val email: String = "", val picture: Boolean = false)

/** Answer of `/api/signup`: how one gets in. */
@Serializable
internal data class SignUp(val open: Boolean = false, val providers: List<String> = emptyList(), val pending: PendingSignIn? = null)

/** Signed in elsewhere, but unknown here. [taken]: an account here has this email. */
@Serializable
data class PendingSignIn(val provider: String, val email: String, val taken: Boolean = false)

/** [available]: the providers the administrator has set up. */
@Serializable
data class Connections(val connected: List<Connection> = emptyList(), val available: List<String> = emptyList(), val password: Boolean = true)

/** `src/shared/github.ts`: copies of projects in repositories. `key` and `repos` only come with the answers that ask for them. */
@Serializable
data class Github(
    /** The administrator has set it up; otherwise nothing of it shows. */
    val on: Boolean = false,
    val account: GithubAccount? = null,
    val syncs: List<GithubSync> = emptyList(),
    val restore: GithubRestore? = null,
    val key: String? = null,
    val repos: List<GithubRepo> = emptyList(),
    /** Connecting goes with a code instead of a sign-in page that leads back here. */
    val device: Boolean = false,
    /** Only with the answers about connecting that way. */
    val code: GithubCode? = null,
    val waiting: Boolean = false,
)

/** To be typed at [url]. [interval]: seconds between two questions whether that has happened. */
@Serializable
data class GithubCode(val userCode: String, val url: String, val interval: Int = 5)

/** What came from GitHub (`way` = `in`) or went there; [what] is `added`, `changed` or `removed`. */
@Serializable
data class GithubFile(val name: String, val what: String, val way: String)

/** Changed on two devices. Without [column] one of them has deleted it, and that side is null. */
@Serializable
data class GithubClash(val key: String, val part: String = "", val name: String = "", val column: String? = null, val mine: String? = null, val theirs: String? = null)

/** [step]: `look`, `fetch`, `merge`, `send`, or null while nothing goes on. */
@Serializable
data class GithubBoth(val step: String? = null, val done: Int = 0, val total: Int = 0, val files: List<GithubFile> = emptyList(), val clashes: List<GithubClash> = emptyList())

@Serializable
data class GithubAccount(val login: String)

@Serializable
data class GithubSync(
    val projectId: String, val repo: String, val private: Boolean = true, val encrypted: Boolean = false,
    val at: String? = null, val error: String? = null, val running: Boolean = false,
    @SerialName("when") val send: GithubWhen = GithubWhen(),
    /** Things changed since it was sent. */
    val changes: Int = 0,
    /** When it goes by itself the next time. */
    val next: String? = null,
    /** Before then not even the button sends anything. */
    val waitUntil: String? = null,
    /** A readable copy on its way to an encrypted one: `key` until the key is put away, then `go`. */
    val turning: String? = null,
    /** Somebody else changed the copy, so nothing is written there until the person says to. */
    val changedThere: Boolean = false,
    /** Only where the app runs for one person alone: changes of other devices are fetched too. */
    val both: GithubBoth? = null,
)

/** `manual`, `time` with [hours] (1, 6, 24) or `changes` with [count] (10, 25, 100). */
@Serializable
data class GithubWhen(val mode: String = "time", val hours: Int = 1, val count: Int = 25)

@Serializable
data class GithubRestore(val repo: String, val done: Int = 0, val total: Int = 0, val projectId: String? = null, val error: String? = null)

@Serializable
data class GithubRepo(val repo: String, val private: Boolean = true, val tasker: Boolean = false)

/** Somebody who can open a project. */
@Serializable
data class Member(val id: String, val name: String = "", val avatar: String = "")

/** `url` is the address for the text, `/api/files/…`. */
@Serializable
data class FileEntry(val id: String, val name: String = "", val mime: String = "", val size: Long = 0, val url: String)

/** What the page behind a link says about itself. `image` is a data address. */
@Serializable
data class LinkPreview(val title: String, val description: String = "", val site: String = "", val image: String? = null)

@Serializable
data class PreviewAnswer(val preview: LinkPreview? = null)

@Serializable
data class ApiToken(
    val id: String,
    val name: String = "",
    val hint: String = "",
    val createdAt: String = "",
    val lastUsedAt: String? = null,
    /** Only in the answer to creating it. */
    val token: String? = null,
)

@Serializable
data class Stub(val id: String, val title: String = "")

@Serializable
data class RefStub(val id: String, val ref: Int, val title: String = "", val kind: String = "task")

@Serializable
data class DrawingMeta(
    val id: String,
    val version: Int = 1,
    val taskId: String? = null,
    val milestoneId: String? = null,
    val name: String = "",
    val order: Double = 0.0,
    val updatedAt: String = "",
    val preview: Boolean = false,
)

@Serializable
data class LogEntry(val at: String, val s: Int = 0, val dn: Int = 0)

@Serializable
data class AddonPresence(val projectId: String, val addon: String = "godot", val name: String = "", val since: String = "")

@Serializable
data class Owner(val name: String = "", val avatar: String = "")

/** `role`: view, edit or owner. */
@Serializable
data class ProjectAccess(val role: String = "view", val owner: Owner? = null)

@Serializable
data class SharedNote(val id: String, val title: String = "", val icon: String = "", val role: String = "view", val owner: String = "")

/** `left`: prompts today, `null` is unlimited. */
@Serializable
data class AiState(val left: Int? = null)

/** Where usage data and feedback go, as `DwellState` in `src/shared/dwell.ts`. */
@Serializable
data class DwellState(
    val url: String,
    val appKey: String,
    val analytics: Boolean = false,
    val feedback: Boolean = false,
    val linked: Boolean = false,
    /** `null` before the person has answered. */
    val agreed: Boolean? = null,
    val askFeedback: Boolean = false,
)

@Serializable
data class Bootstrap(
    val projects: List<Project> = emptyList(),
    val marks: List<Mark> = emptyList(),
    val groups: List<Group> = emptyList(),
    val milestones: List<Milestone> = emptyList(),
    val releases: List<Release> = emptyList(),
    val stages: List<ReleaseStage> = emptyList(),
    val headings: List<ReleaseHeading> = emptyList(),
    val tasks: List<Task> = emptyList(),
    val pillars: List<Pillar> = emptyList(),
    val terms: List<Term> = emptyList(),
    val catalogs: List<Catalog> = emptyList(),
    val notes: List<Note> = emptyList(),
    val archivedTasks: List<Task> = emptyList(),
    val stubs: List<Stub> = emptyList(),
    val refStubs: List<RefStub> = emptyList(),
    val archiveCounts: Map<String, Int> = emptyMap(),
    val drawings: List<DrawingMeta> = emptyList(),
    val milestoneLog: Map<String, List<LogEntry>> = emptyMap(),
    val addons: List<AddonPresence> = emptyList(),
    val live: Boolean = false,
    val access: Map<String, ProjectAccess> = emptyMap(),
    val sharedNotes: List<SharedNote> = emptyList(),
    val shared: List<String> = emptyList(),
    /** `null` as long as no administrator has set it up. */
    val ai: AiState? = null,
    /** `null`: no Dwell server is set up. */
    val dwell: DwellState? = null,
)

@Serializable
data class ArchiveEntry(
    val kind: String,
    val id: String,
    val projectId: String,
    val title: String = "",
    val archivedAt: String = "",
    val parentTitle: String? = null,
    val milestoneTitle: String? = null,
)

@Serializable
data class ArchivePage(
    val total: Int = 0,
    val entries: List<ArchiveEntry> = emptyList(),
    val tasks: List<Task> = emptyList(),
    val milestones: List<Milestone> = emptyList(),
)

@Serializable
data class TrashEntry(
    val id: String,
    val kind: String = "",
    val title: String = "",
    val projectId: String? = null,
    val deletedAt: String = "",
    val taskCount: Int = 0,
    val noteCount: Int = 0,
    val where: String = "",
    val drawingCount: Int = 0,
    val milestoneCount: Int = 0,
    val color: String? = null,
    val imageId: String? = null,
    /** The ids of what comes back with it. */
    val holds: List<String> = emptyList(),
)

@Serializable
data class TrashList(val days: Int = 30, val entries: List<TrashEntry> = emptyList())

/** `kind`: task, milestone, project, mark or note. */
@Serializable
data class ImageUse(val kind: String, val id: String, val title: String = "")

@Serializable
data class ImageUsage(
    val live: List<ImageUse> = emptyList(),
    val archived: List<ImageUse> = emptyList(),
    val trashed: List<ImageUse> = emptyList(),
)

@Serializable
data class ImageEntry(
    val id: String,
    val projectId: String? = null,
    val folderId: String? = null,
    val name: String = "",
    val mime: String = "",
    val width: Int = 0,
    val height: Int = 0,
    val size: Long = 0,
    val createdAt: String = "",
    val deletedAt: String? = null,
    val usage: ImageUsage? = null,
)

@Serializable
data class ImageFolder(
    val id: String,
    val projectId: String? = null,
    val parentId: String? = null,
    val name: String = "",
    val createdAt: String = "",
)

@Serializable
data class ImageList(val images: List<ImageEntry> = emptyList(), val folders: List<ImageFolder> = emptyList())

@Serializable
data class SharePerson(val id: String, val name: String = "", val email: String = "", val avatar: String = "", val role: String = "view")

@Serializable
data class ShareSource(val id: String, val title: String = "", val kind: String = "project")

/** `level`: restricted, account or everyone. `role`: view or edit. */
@Serializable
data class ShareInfo(
    val level: String = "restricted",
    val role: String = "view",
    val people: List<SharePerson> = emptyList(),
    val inherited: List<ShareSource> = emptyList(),
    /** The sub-projects the link opens. */
    val subs: List<String> = emptyList(),
)

@Serializable
data class ChangelogTask(
    val id: String,
    val ref: Int = 0,
    val version: Int = 1,
    val parentId: String? = null,
    val milestoneId: String? = null,
    val title: String = "",
    val status: SetStatus = SetStatus.Open,
    val changelog: String = "",
    val changelogSkip: Boolean = false,
    val changelogOrder: Double = 0.0,
    val archived: Boolean = false,
)

@Serializable
data class ChangelogMilestone(
    val id: String,
    val ref: Int = 0,
    val title: String = "",
    val status: SetStatus = SetStatus.Open,
    val archived: Boolean = false,
    val inherited: Boolean = false,
)

@Serializable
data class ChangelogData(val milestones: List<ChangelogMilestone> = emptyList(), val tasks: List<ChangelogTask> = emptyList())

/** `kind`: desc, maturity or title. */
@Serializable
data class SectionLogEntry(val at: String, val kind: String, val before: String = "", val after: String = "")

@Serializable
data class DesignStand(val count: Int = 0, val last: String? = null, val sections: Map<String, String> = emptyMap())

@Serializable
data class CodecksSummary(
    val projects: List<String> = emptyList(),
    val sections: List<String> = emptyList(),
    val labels: List<String> = emptyList(),
    val milestones: List<String> = emptyList(),
    val tasks: Int = 0,
    val subtasks: Int = 0,
    val docs: Int = 0,
    val unclear: Int = 0,
)

@Serializable
data class CodecksRefChange(val code: String, val ref: Int? = null, val target: String? = null, val link: String? = null, val reason: String? = null)

@Serializable
data class CodecksRefText(val kind: String, val id: String, val title: String = "", val changes: List<CodecksRefChange> = emptyList())

@Serializable
data class CodecksRefsResult(
    val texts: List<CodecksRefText> = emptyList(),
    val skipped: List<String> = emptyList(),
    val unknownProjects: List<String> = emptyList(),
)

@Serializable
data class GraphPoint(val x: Double, val y: Double)

/** Where things lie on the dependency board; `edges` are the bends of the arrows. */
@Serializable
data class GraphLayout(val nodes: Map<String, GraphPoint> = emptyMap(), val edges: Map<String, List<GraphPoint>> = emptyMap())

/** The number as it is shown; what the server does not have yet has none. */
fun refText(ref: Int): String = if (ref == 0) "$…" else "$$ref"

fun Item.isArchived(): Boolean = archivedAt != null
fun Release.isArchived(): Boolean = archivedAt != null
fun Item.isDone(): Boolean = status == SetStatus.Done
