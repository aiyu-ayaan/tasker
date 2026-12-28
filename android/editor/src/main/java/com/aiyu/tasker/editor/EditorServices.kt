package com.aiyu.tasker.editor

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.model.LinkPreview
import com.aiyu.tasker.engine.model.Member
import com.aiyu.tasker.engine.model.Term
import com.aiyu.tasker.engine.text.FileLink

/** What is being written. */
sealed interface EditorSource {
    /** A page several people write in. */
    data class Live(val page: LivePage) : EditorSource
    /** Text that `onChange` gets as Markdown after each change. */
    data class Markdown(val text: String, val onChange: (String) -> Unit, val readOnly: Boolean) : EditorSource
}

data class RefInfo(val ref: Int, val title: String, val done: Boolean, val id: String)

/** A page one can link to; `icon` may be empty, `where` names another project it is in. */
data class PageInfo(val id: String, val title: String, val icon: String, val where: String)

/** What the editor needs to know about the rest of the app. */
interface EditorServices {
    val canCreateTask: Boolean
    fun refTitle(ref: Int): RefInfo?
    fun openRef(ref: Int)
    fun searchRefs(query: String): List<RefInfo>
    /** The glossary of the project; its words are marked in the text. */
    val terms: List<Term>
    /** Not in a single shared page and not for viewers, as on the web. */
    val canUpload: Boolean
    fun page(id: String): PageInfo?
    fun searchPages(query: String): List<PageInfo>
    val canCreatePage: Boolean
    /** Creates a page below this one. */
    fun createPage(title: String, onPage: (id: String) -> Unit)
    fun createTask(title: String, onRef: (Int) -> Unit)
    fun pickImage(onPicked: (src: String, alt: String) -> Unit)
    /** One of the pages, chosen from a list. */
    fun pickPage(onPage: (PageInfo) -> Unit)
    /** Any file, which is uploaded; `href` is its address for the text. */
    fun pickFile(onFile: (href: String, name: String) -> Unit)
    /** How far an upload or download is: 0 to 1, below 0 if nobody knows, `null` if there is none. */
    val transfer: Float?
    fun drawings(): List<String>
    val canCreateDrawing: Boolean
    fun createDrawing(onName: (String) -> Unit)
    fun catalogs(): List<String>
    fun createCatalog(onName: (String) -> Unit)
    fun person(id: String): Member?
    fun searchPeople(query: String): List<Member>
    fun openUrl(url: String)
    /** What is behind a link; `null` if nothing is known or it may not be asked for. */
    suspend fun preview(url: String): LinkPreview?
    /** An administrator has set up the AI, and this text may be given to it. */
    val canAskAi: Boolean
    /** The id of the page, task, milestone, release or section the text belongs to. */
    val textId: String?
    /** The title of the task or milestone the text belongs to; `null` for everything else. */
    val aiTitle: String?
    fun useTitle(title: String)
    /** Prompts today; `null` is unlimited. */
    val aiLeft: Int?
    /** `onText` gets the answer piece by piece. `true`: it became too long and stops in the middle. */
    suspend fun askAi(action: String, text: String, more: String, onText: (String) -> Unit): Boolean
    /** The text of another page is shown, so a synced block in it is only a link. */
    val nested: Boolean
    /** Can the text of this page stand here? Not in itself, and not if one cannot see it. */
    fun canShow(id: String): Boolean

    @Composable fun Picture(src: String, alt: String, modifier: Modifier)
    @Composable fun Drawing(name: String, modifier: Modifier)
    @Composable fun CatalogView(name: String, editable: Boolean)
    @Composable fun PageText(id: String)
    /** A player or a card for an uploaded file. */
    @Composable fun FileView(file: FileLink, name: String)
}
