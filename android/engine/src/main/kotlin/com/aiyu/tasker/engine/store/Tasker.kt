package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.TaskerApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import okhttp3.OkHttpClient

/** Where a task goes. Only what is set changes; `Place.Unsorted` clears every container. */
data class Place(
    val projectId: String? = null,
    val parentId: String? = null,
    val milestoneId: String? = null,
    val groupId: String? = null,
    val releaseId: String? = null,
    val doc: Boolean = false,
    /** Position among its new siblings; `null` is the end. */
    val index: Int? = null,
)

sealed interface Bulk {
    data class SetStatus(val status: com.aiyu.tasker.engine.model.SetStatus) : Bulk
    data class Prio(val prio: Int) : Bulk
    data class SetMark(val mark: Mark?) : Bulk
    data class Tag(val tag: String, val add: Boolean) : Bulk
    data class Move(val place: Place) : Bulk
    data object Archive : Bulk
    data object Trash : Bulk
}

/**
 * The app without its surface: everything `src/client/store.ts` does. The surface shows [state] and calls these.
 * All of it may be called from the main thread; what talks to the server runs in [scope] and reports through
 * `state.notice`. Functions that `suspend` answer directly and throw `ApiException`.
 */
class Tasker(private val storage: Storage, private val scope: CoroutineScope, http: OkHttpClient) {
    val state: StateFlow<TaskerState> get() = TODO("backend")
    /** For what only one dialog needs: tokens, people, sharing, changelog, history, imports, board layouts. */
    val api: TaskerApi get() = TODO("backend")
    /** With the session, for pictures from the server. */
    val client: OkHttpClient get() = TODO("backend")

    /* ---- Server and account */
    /** Reads what is stored and goes on from there. Once, at the start. */
    fun start(): Unit = TODO("backend")
    /** Checks `/api/health`; https is tried first if the address has no scheme. Throws if there is no Tasker. */
    suspend fun useServer(address: String): Unit = TODO("backend")
    fun forgetServer(): Unit = TODO("backend")
    suspend fun signIn(email: String, password: String, keep: Boolean): Unit = TODO("backend")
    suspend fun signUp(name: String, email: String, password: String): Unit = TODO("backend")
    suspend fun resetPassword(token: String, password: String): Unit = TODO("backend")
    fun signOut(): Unit = TODO("backend")
    fun retry(): Unit = TODO("backend")
    /** A link to this app: `/s/<id>`, `/<project>/<task>`, `web+tasker:…`, a reset link. False if it is none. */
    fun openLink(link: String): Boolean = TODO("backend")
    /** Back from something shared by link to one's own projects. */
    fun closeFile(): Unit = TODO("backend")
    /** The app came back to the front, or the network did. */
    fun hurry(): Unit = TODO("backend")

    /* ---- Looking around */
    fun reload(): Unit = TODO("backend")
    fun setScope(projectId: String): Unit = TODO("backend")
    fun setView(view: View): Unit = TODO("backend")
    fun setFilter(filter: OutlineFilter): Unit = TODO("backend")
    fun setLayout(layout: Layout): Unit = TODO("backend")
    fun setHideDone(hide: Boolean): Unit = TODO("backend")
    fun setCollapsed(id: String, collapsed: Boolean): Unit = TODO("backend")
    fun select(id: String?): Unit = TODO("backend")
    fun openNote(id: String?): Unit = TODO("backend")
    /** Goes to where a task, milestone, release or page stands, as `reveal` in the store. */
    fun reveal(id: String): Unit = TODO("backend")
    fun dismissNotice(): Unit = TODO("backend")
    fun toggleMulti(id: String): Unit = TODO("backend")
    fun setMulti(ids: Set<String>): Unit = TODO("backend")

    /* ---- Changing things */
    fun undo(): Unit = TODO("backend")
    /** Shown at once, taken back if the server refuses. `kind` as in `/api/kind/<kind>`. */
    fun patch(kind: String, id: String, changes: Map<String, JsonElement>): Unit = TODO("backend")
    /** Creates something and answers with its id. */
    suspend fun create(kind: String, input: JsonObject): String = TODO("backend")
    suspend fun addTask(title: String, place: Place, extra: JsonObject = JsonObject(emptyMap())): String = TODO("backend")
    suspend fun addProject(name: String, mode: ProjectMode, parentId: String? = null): String = TODO("backend")
    suspend fun addNote(projectId: String, parentId: String? = null, title: String = "", desc: String = ""): String = TODO("backend")
    fun move(id: String, place: Place): Unit = TODO("backend")
    /** One place up (-1) or down (1) among its siblings: task, milestone, group, release, project or note. */
    fun moveBy(id: String, by: Int): Unit = TODO("backend")
    fun canMoveBy(id: String, by: Int): Boolean = TODO("backend")
    fun indent(id: String): Unit = TODO("backend")
    fun outdent(id: String): Unit = TODO("backend")
    fun placeProject(id: String, parentId: String?): Unit = TODO("backend")
    fun placeNote(id: String, parentId: String?): Unit = TODO("backend")
    fun setMilestoneStatus(id: String, status: SetStatus): Unit = TODO("backend")
    fun duplicate(id: String): Unit = TODO("backend")
    fun toMilestone(taskId: String): Unit = TODO("backend")
    fun toTask(milestoneId: String): Unit = TODO("backend")
    fun toSubtasks(id: String, items: List<Int>? = null, headings: List<Int>? = null): Unit = TODO("backend")
    fun releaseFrom(milestoneId: String): Unit = TODO("backend")
    fun addDependency(id: String, needs: String): Unit = TODO("backend")
    fun removeDependency(id: String, needs: String): Unit = TODO("backend")
    fun archive(kind: String, id: String): Unit = TODO("backend")
    fun unarchive(kind: String, id: String): Unit = TODO("backend")
    fun archiveDone(): Unit = TODO("backend")
    fun trash(kind: String, id: String): Unit = TODO("backend")
    fun destroy(kind: String, id: String): Unit = TODO("backend")
    fun bulk(action: Bulk): Unit = TODO("backend")
    /** Puts the selected tasks under a new one. */
    fun groupSelected(): Unit = TODO("backend")

    /* ---- Archive, trash, pictures */
    fun searchArchive(query: String): Unit = TODO("backend")
    fun moreArchive(): Unit = TODO("backend")
    fun restoreTrash(id: String): Unit = TODO("backend")
    fun purgeTrash(ids: List<String>): Unit = TODO("backend")
    /** `bytes` and `thumb` are WebP or PNG within the limits of the settings. Answers with the picture. */
    suspend fun addImage(name: String, bytes: ByteArray, thumb: ByteArray, mime: String, width: Int, height: Int, projectId: String?, folderId: String? = null): ImageEntry = TODO("backend")
    fun trashImages(ids: List<String>): Unit = TODO("backend")
    fun restoreImages(ids: List<String>): Unit = TODO("backend")
    fun destroyImages(ids: List<String>): Unit = TODO("backend")
    fun addFolder(name: String, projectId: String?, parentId: String?): Unit = TODO("backend")
    fun patchFolder(id: String, name: String? = null, parentId: String? = null, toTop: Boolean = false): Unit = TODO("backend")
    fun deleteFolder(id: String, withContents: Boolean): Unit = TODO("backend")
    fun sortIntoFolder(ids: List<String>, folderId: String?): Unit = TODO("backend")
    fun imageUrl(id: String, small: Boolean = false): String = TODO("backend")
    /** The drawing as a picture; the server answers 204 if there is none yet. */
    fun drawingUrl(ownerId: String, name: String, dark: Boolean): String = TODO("backend")
    /** Makes an address from a text (`/api/bilder/…`) complete. */
    fun absolute(url: String): String = TODO("backend")

    /* ---- Design book */
    /** `rows`: every section with its level, in order. */
    fun setOutline(projectId: String, rows: List<Pair<String, Int>>): Unit = TODO("backend")

    /* ---- Settings and account */
    fun setSettings(changes: Map<String, JsonElement>): Unit = TODO("backend")
    suspend fun updateAccount(name: String, avatar: String): Unit = TODO("backend")

    /* ---- Pages */
    /** null without a live server: then [saveNote] does it. */
    fun joinPage(noteId: String): LivePage? = TODO("backend")
    /** Without a live server; waits a moment for more before it sends. */
    fun saveNote(id: String, desc: String): Unit = TODO("backend")
    fun setGuestName(name: String): Unit = TODO("backend")

    fun refineInGodot(taskId: String, prompt: String?): Unit = TODO("backend")
    fun leaveShared(id: String): Unit = TODO("backend")
}
