package com.aiyu.tasker.engine.live

import com.aiyu.tasker.engine.seal.SealKey
import kotlinx.serialization.json.JsonObject

/** Keeps opened pages on the device. `waits`: something in it is not confirmed by the server. */
internal interface Pages {
    /** It has arrived: from now on it opens without a connection as well. */
    fun opened(id: String)
    suspend fun read(id: String, waits: Boolean): JsonObject?
    fun keep(id: String, page: JsonObject, waits: Boolean)
    fun forget(id: String)
    /** The key of this device. With it a page opens even if the encryption of its project has changed since. */
    val guard: SealKey? get() = null
}
