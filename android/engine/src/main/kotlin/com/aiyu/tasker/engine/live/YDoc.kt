package com.aiyu.tasker.engine.live

/** The Rust core (`ydoc/rust/src/jni.rs`), found by these names. */
internal object YNative {
    init { System.loadLibrary("ydoc") }

    @JvmStatic external fun create(): Long
    @JvmStatic external fun free(h: Long)
    @JvmStatic external fun apply(h: Long, update: ByteArray)
    @JvmStatic external fun stateVector(h: Long): ByteArray
    @JvmStatic external fun diff(h: Long, sv: ByteArray): ByteArray
    @JvmStatic external fun take(h: Long): ByteArray
    @JvmStatic external fun json(h: Long): String
    @JvmStatic external fun set(h: Long, json: String)
    @JvmStatic external fun undo(h: Long, redo: Boolean): Boolean
    @JvmStatic external fun stopCapturing(h: Long)
    @JvmStatic external fun cursor(h: Long, path: IntArray, offset: Int): String?
    @JvmStatic external fun locate(h: Long, cursor: String): IntArray?
}
