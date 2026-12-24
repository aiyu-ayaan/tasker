package com.aiyu.tasker.engine.live

import kotlinx.serialization.json.JsonObject

/** Keeps opened pages on the device. `waits`: something in it is not confirmed by the server. */
internal interface Pages {
    /** It has arrived: from now on it opens without a connection as well. */
    fun opened(id: String)
    suspend fun read(id: String, waits: Boolean): JsonObject?
    fun keep(id: String, page: JsonObject, waits: Boolean)
    fun forget(id: String)
}
