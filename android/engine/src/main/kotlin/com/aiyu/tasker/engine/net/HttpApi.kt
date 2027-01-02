package com.aiyu.tasker.engine.net

import com.aiyu.tasker.engine.model.*
import kotlinx.serialization.json.*

internal class HttpApi(private val http: Http) : TaskerApi {
    override suspend fun changePassword(current: String, next: String) {
        http.send("POST", "/api/password", obj("current" to current, "next" to next))
    }

    override suspend fun profile(zone: String): Profile = http.get("/api/profile?tz=${part(zone)}")
    override suspend fun preview(url: String): LinkPreview? = http.get<PreviewAnswer>("/api/preview?url=${part(url)}").preview
    override suspend fun icons(query: String, colorful: Boolean): List<FoundIcon> = list("/api/icons?q=${part(query)}&colorful=${if (colorful) 1 else 0}", "icons")
    override suspend fun picture(url: String): ByteArray = http.answer(http.request("/api/picture?url=${part(url)}").build()) {
        // The server says why, as with every other request.
        if (!it.isSuccessful) throw ApiException(runCatching { Json.parseToJsonElement(it.body.string()).jsonObject.getValue("error").jsonPrimitive.content }.getOrDefault("HTTP ${it.code}"), it.code)
        it.body.bytes()
    }
    override suspend fun tokens(): List<ApiToken> = list("/api/tokens", "tokens")
    override suspend fun createToken(name: String): ApiToken = http.post("/api/tokens", obj("name" to name))
    override suspend fun revokeToken(id: String) {
        http.send("DELETE", "/api/tokens/${part(id)}")
    }


    override suspend fun share(id: String): ShareInfo = http.get("/api/share/${part(id)}")
    override suspend fun setShareLink(id: String, level: String, role: String, subs: List<String>?): ShareInfo {
        val body = obj("level" to level, "role" to role)
        return decode(http.send("PUT", "/api/share/${part(id)}", if (subs == null) body else JsonObject(body + ("subs" to JsonArray(subs.map(::JsonPrimitive))))))
    }
    override suspend fun unshare(id: String): ShareInfo = decode(http.send("DELETE", "/api/share/${part(id)}"))
    override suspend fun sharePerson(id: String, email: String, role: String): ShareInfo =
        http.post("/api/share/${part(id)}/people", obj("email" to email, "role" to role))
    override suspend fun unsharePerson(id: String, userId: String): ShareInfo =
        decode(http.send("DELETE", "/api/share/${part(id)}/people/${part(userId)}"))
    override fun shareLink(id: String): String = http.url("/s/$id").toString()

    override suspend fun changelog(releaseId: String): ChangelogData = http.get("/api/changelog/${part(releaseId)}")
    override suspend fun sectionLog(id: String, since: String?): List<SectionLogEntry> =
        list("/api/design/verlauf/${part(id)}${since(since)}", "entries")
    override suspend fun designStand(projectId: String, since: String?): DesignStand =
        http.get("/api/design/stand/${part(projectId)}${since(since)}")

    override suspend fun graph(id: String): GraphLayout = http.get("/api/graph/${part(id)}")
    override suspend fun putGraph(id: String, layout: GraphLayout) {
        http.send("PUT", "/api/graph/${part(id)}", json.encodeToJsonElement(GraphLayout.serializer(), layout))
    }

    override suspend fun addDrawing(ownerKind: String, ownerId: String, name: String?): DrawingMeta =
        http.post("/api/drawings", JsonObject(obj("${ownerKind}Id" to ownerId) + if (name == null) emptyMap() else obj("name" to name)))
    override suspend fun deleteDrawing(id: String) {
        http.send("DELETE", "/api/drawings/${part(id)}")
    }

    override suspend fun importCodecks(csv: String, dryRun: Boolean): CodecksSummary =
        http.post("/api/import/codecks", obj("csv" to csv, "dryRun" to dryRun))
    override suspend fun convertCodecksRefs(csvs: List<String>, dryRun: Boolean): CodecksRefsResult =
        http.post("/api/import/codecks-refs", obj("csvs" to csvs, "dryRun" to dryRun))

    private fun since(at: String?) = if (at == null) "" else "?since=${part(at)}"
    private suspend inline fun <reified T> decode(e: JsonElement): T = http.decode(kotlinx.serialization.serializer<T>(), e)
    private suspend inline fun <reified T> list(path: String, key: String): List<T> =
        decode(http.send("GET", path).jsonObject.getValue(key))
}
