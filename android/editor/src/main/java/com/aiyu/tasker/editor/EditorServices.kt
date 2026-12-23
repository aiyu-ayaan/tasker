package com.aiyu.tasker.editor

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.aiyu.tasker.engine.live.LivePage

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
    fun page(id: String): PageInfo?
    fun searchPages(query: String): List<PageInfo>
    val canCreatePage: Boolean
    /** Creates a page below this one. */
    fun createPage(title: String, onPage: (id: String) -> Unit)
    fun createTask(title: String, onRef: (Int) -> Unit)
    fun pickImage(onPicked: (src: String, alt: String) -> Unit)
    fun drawings(): List<String>
    fun catalogs(): List<String>
    fun openUrl(url: String)

    @Composable fun Picture(src: String, alt: String, modifier: Modifier)
    @Composable fun Drawing(name: String, modifier: Modifier)
    @Composable fun CatalogView(name: String)
}
