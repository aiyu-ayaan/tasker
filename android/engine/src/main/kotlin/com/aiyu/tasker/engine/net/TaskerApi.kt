package com.aiyu.tasker.engine.net

import com.aiyu.tasker.engine.model.*
import kotlinx.serialization.json.JsonElement

/** What the server said, or `status` 0 if it could not be reached. */
class ApiException(
    message: String, val status: Int, val current: JsonElement? = null,
    /** The answer is a question: `replace` or `key`. */
    val ask: String? = null,
    /** The account elsewhere has to be connected again. */
    val reconnect: Boolean = false,
) : Exception(message)

/** The routes only one dialog needs. The rest is behind `Tasker`. */
interface TaskerApi {
    suspend fun changePassword(current: String, next: String)
    /** [zone]: the time zone of the person, which decides what a day is. */
    suspend fun profile(zone: String): Profile
    suspend fun preview(url: String): LinkPreview?
    /** Free icons for [query] with their drawing: [colorful] ones, or those in `currentColor`. */
    suspend fun icons(query: String, colorful: Boolean): List<FoundIcon>
    /** The bytes behind an address, fetched by the server. */
    suspend fun picture(url: String): ByteArray
    suspend fun tokens(): List<ApiToken>
    suspend fun createToken(name: String): ApiToken
    suspend fun revokeToken(id: String)
    suspend fun share(id: String): ShareInfo
    /** `subs`: the sub-projects the link opens; null leaves them as they are. */
    suspend fun setShareLink(id: String, level: String, role: String, subs: List<String>? = null): ShareInfo
    /** Private again: the link and everybody listed go. */
    suspend fun unshare(id: String): ShareInfo
    suspend fun sharePerson(id: String, email: String, role: String): ShareInfo
    suspend fun unsharePerson(id: String, userId: String): ShareInfo
    fun shareLink(id: String): String
    suspend fun changelog(releaseId: String): ChangelogData
    suspend fun sectionLog(id: String, since: String?): List<SectionLogEntry>
    suspend fun designStand(projectId: String, since: String?): DesignStand
    suspend fun graph(id: String): GraphLayout
    suspend fun putGraph(id: String, layout: GraphLayout)
    suspend fun addDrawing(ownerKind: String, ownerId: String, name: String?): DrawingMeta
    suspend fun deleteDrawing(id: String)
    suspend fun importCodecks(csv: String, dryRun: Boolean): CodecksSummary
    suspend fun convertCodecksRefs(csvs: List<String>, dryRun: Boolean): CodecksRefsResult
}
