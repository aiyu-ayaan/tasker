package com.aiyu.tasker.engine.store

/** The server on the device itself, for one person alone. The same program as elsewhere, so nothing else in the app differs. */
interface LocalServer {
    /** Not every build brings it along, and not for every processor. */
    val available: Boolean

    /** Starts it unless it runs, and keeps it running. It does not answer at once. */
    suspend fun start(): Running

    /** What was written stays on the device. */
    fun stop()

    /** [key] signs in, at `/api/local`. */
    data class Running(val origin: String, val key: String)
}
