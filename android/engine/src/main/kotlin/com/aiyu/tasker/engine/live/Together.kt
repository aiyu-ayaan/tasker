package com.aiyu.tasker.engine.live

import com.aiyu.tasker.engine.logic.mergeText
import com.aiyu.tasker.engine.net.json
import com.aiyu.tasker.engine.seal.*
import com.aiyu.tasker.engine.text.*

/** What a live document of an encrypted project needs besides the connection. */
internal class LiveSealing(val project: String, private val key: SealKey, private val id: String, private val removed: String) {
    fun seal(data: ByteArray): ByteArray = sealBytes(key, "live.$id", data)
    fun open(data: ByteArray): ByteArray = openBytes(key, "live.$id", data)
    fun sealText(s: String): String = sealText(key, project, s)
    /** Throws instead of giving something that must not be stored. */
    fun openText(s: String): String = openWhole(key, project, s, removed)
}

/** As long as a description may be. */
private const val MAX_TEXT = 200_000

internal class Together(val text: String, val wrote: Boolean, val full: Boolean)

/** Brings a page and its document together, port of `bringTogether` in `src/client/liveText.ts`, where it is explained. */
internal fun bringTogether(page: Long, base: String?, now: String): Together {
    fun parse(md: String) = withTrailingLine(parseMarkdown(md))
    fun write(md: String) = YNative.set(page, json.encodeToString(DocNode.serializer(), parse(md)))
    if (base == null) {
        write(now)
        return Together(now, wrote = true, full = false)
    }
    val ours = serializeMarkdown(json.decodeFromString(DocNode.serializer(), YNative.json(page)))
    val theirs = serializeMarkdown(parse(now))
    val before = if (ours == base) ours else serializeMarkdown(parse(base))
    val merged = if (now == base) ours else mergeText(before, ours, theirs).text
    val wrote = merged != ours
    if (wrote) write(merged)
    return when {
        merged == theirs -> Together(now, wrote, false)
        merged.length > MAX_TEXT -> Together(now, wrote, true)
        else -> Together(merged, wrote, false)
    }
}
