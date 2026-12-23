package com.aiyu.tasker.engine.logic

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Which GitHub release the app should update to; the same rules as `src/shared/updates.mjs`. */
enum class UpdateChannel { Alpha, Beta, Stable }

data class AppUpdate(val version: String, val url: String, val notes: String)

const val REPOSITORY = "aiyu-ayaan/tasker"
const val RELEASES_URL = "https://api.github.com/repos/$REPOSITORY/releases?per_page=30"
private const val DOWNLOADS = "https://github.com/$REPOSITORY/releases/download/"

@Serializable
private data class Asset(val name: String, @SerialName("browser_download_url") val url: String)

@Serializable
private data class GitRelease(@SerialName("tag_name") val tag: String, val body: String? = null, val assets: List<Asset> = emptyList())

private val VERSION = Regex("""v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta)\.(\d+))?""")
private val JSON = Json { ignoreUnknownKeys = true }

/** `1.2.3-beta.4` as major, minor, patch, stage, number; `null` for any other shape. */
private fun key(text: String): List<Int>? {
    val m = VERSION.matchEntire(text.trim()) ?: return null
    val (major, minor, patch, stage, number) = m.destructured
    // A stable release has no pre-release number and still sorts above all its pre-releases.
    val level = UpdateChannel.entries.indexOfFirst { it.name.equals(stage.ifEmpty { "stable" }, ignoreCase = true) }
    return listOf(major, minor, patch).map { it.toIntOrNull() ?: return null } + level + (number.toIntOrNull() ?: Int.MAX_VALUE)
}

private fun newer(a: List<Int>, b: List<Int>) = a.indices.firstOrNull { a[it] != b[it] }?.let { a[it] > b[it] } ?: false

/** The channel a build belongs to: whoever installed an alpha wants alphas. */
fun channelOf(version: String) = UpdateChannel.entries[key(version)?.get(3) ?: UpdateChannel.Stable.ordinal]

/** The newest release on [channel] (which also takes every steadier one) that is newer than [installed] and has an APK. */
fun pickUpdate(releases: String, installed: String, channel: UpdateChannel): AppUpdate? {
    var best = key(installed) ?: return null
    var found: AppUpdate? = null
    for (r in JSON.decodeFromString<List<GitRelease>>(releases)) {
        val k = key(r.tag) ?: continue
        val apk = r.assets.firstOrNull { it.name.endsWith(".apk") && it.url.startsWith(DOWNLOADS) } ?: continue
        if (k[3] < channel.ordinal || !newer(k, best)) continue
        best = k
        found = AppUpdate(r.tag.removePrefix("v"), apk.url, r.body.orEmpty())
    }
    return found
}
