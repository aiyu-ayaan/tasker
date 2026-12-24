package com.aiyu.tasker.engine.live

import com.aiyu.tasker.engine.net.json
import com.aiyu.tasker.engine.seal.SealKey
import com.aiyu.tasker.engine.seal.newKey
import com.aiyu.tasker.engine.text.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import mockwebserver3.*
import okhttp3.*
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/** What was written in a page reaches the server after the app was ended, whether its document is still the same or not. */
class KeptPageTest {
    private class Memory : Pages {
        val kept = HashMap<String, Pair<JsonObject, Boolean>>()
        override fun opened(id: String) {}
        override suspend fun read(id: String, waits: Boolean) = kept[id]?.takeIf { it.second == waits }?.first
        override fun keep(id: String, page: JsonObject, waits: Boolean) { kept[id] = page to waits }
        override fun forget(id: String) { kept.remove(id) }
        override var guard: SealKey? = null
    }
    private object Nobody : LiveListener {
        override fun event(data: JsonObject) {}
        override fun ready() {}
        override fun lost() {}
        override fun refused() {}
    }

    private fun made(md: String): ByteArray = YNative.create().let { h ->
        YNative.set(h, json.encodeToString(DocNode.serializer(), withTrailingLine(parseMarkdown(md))))
        YNative.diff(h, byteArrayOf(0)).also { YNative.free(h) }
    }

    /** Sends [state] to whoever opens the page and takes what comes without confirming it. */
    private class Room(val epoch: Long, val state: ByteArray, val confirms: Boolean) : WebSocketListener() {
        val edits = CopyOnWriteArrayList<ByteArray>()
        override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send("{\"ready\":1}") }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            val b = bytes.toByteArray()
            val name = b.copyOf(2 + b[1])
            fun send(kind: Int, data: ByteArray) = webSocket.send(name.also { it[0] = kind.toByte() }.plus(data).toByteString())
            when (b[0].toInt()) {
                10 -> send(5, ByteArray(0))
                1 -> ByteBuffer.allocate(14 + state.size).put(2).putLong(epoch).putInt(1).put(0).put(state).array().let { send(1, it) }
                2 -> {
                    edits += b.copyOfRange(name.size + 4, b.size)
                    if (confirms) send(4, b.copyOfRange(name.size, name.size + 4))
                }
            }
        }
        val text get() = YNative.create().let { h ->
            (listOf(state) + edits).forEach { YNative.apply(h, it) }
            serializeMarkdown(json.decodeFromString(DocNode.serializer(), YNative.json(h))).also { YNative.free(h) }
        }
    }

    /** [decrypted]: the page is from an encrypted project that no longer is, and the app hears of it only after it was refused. */
    private fun again(epoch: Long, then: String?, decrypted: Boolean = false): String {
        val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        var room: Room? = null
        val server = MockWebServer()
        server.dispatcher = object : mockwebserver3.Dispatcher() {
            override fun dispatch(request: RecordedRequest) = room?.let { MockResponse.Builder().webSocketUpgrade(it).build() } ?: MockResponse(502)
        }
        server.start()
        val pages = Memory().apply { if (decrypted) guard = SealKey(newKey()) }
        var key: LiveKey = LiveKey.None
        val scope = CoroutineScope(SupervisorJob() + thread)
        fun socket() = LiveSocket(OkHttpClient(), server.url("/live"), scope, Nobody, sealingFor = { key }, pages = pages)
        fun LivePage.text() = state.value.doc?.let(::serializeMarkdown).orEmpty()
        suspend fun until(what: String, ok: () -> Boolean) = try { withTimeout(8_000) { while (!ok()) delay(5) } } catch (_: TimeoutCancellationException) { throw AssertionError("$what ${pages.kept}") }
        try {
            return runBlocking(thread) {
                val old = made("One\n\nTwo")
                room = Room(7, old, false)
                val a = socket()
                val page = a.join("n")
                until("arrived") { page.state.value.canWrite }
                page.state.value.let { s -> assertTrue(page.edit(Edits.replace(s.doc!!, listOf(0), 3, 3, " and mine").doc, s.remote)) }
                until("kept") { pages.kept["n"]?.second == true }
                a.stop()
                room = null

                // Without a connection it opens as it was.
                val b = socket()
                val offline = b.join("n")
                until("opens") { "One and mine" in offline.text() }
                assertTrue(offline.state.value.canWrite && offline.state.value.pending)
                b.stop()
                if (decrypted) {
                    pages.kept["n"] = pages.kept.getValue("n").let { (page, waits) -> JsonObject(page + ("project" to JsonPrimitive("p"))) to waits }
                    key = LiveKey.Of(LiveSealing("p", SealKey(newKey()), "n", ""))
                }

                val last = Room(epoch, then?.let(::made) ?: old, true)
                room = last
                val c = socket()
                c.deliver(listOf("n"))
                if (decrypted) {
                    val seen = c.join("n")
                    until("refused") { seen.state.value.gone }
                    assertTrue("stays on the device", pages.kept["n"]?.second == true)
                    key = LiveKey.None
                    c.resealed()
                }
                until("confirmed") { pages.kept["n"]?.second == false }
                c.stop()
                last.text
            }
        } finally {
            scope.cancel(); server.close(); thread.close()
        }
    }

    @Test fun `the same document gets what it is missing`() = assertEquals("One and mine\n\nTwo", again(7, null).trim())
    @Test fun `a page decrypted meanwhile gets it as well`() = assertEquals("One and mine\n\nTwo\n\nThree", again(8, "One\n\nTwo\n\nThree", decrypted = true).trim())
    @Test fun `another document gets it merged in as text`() = assertEquals("One and mine\n\nTwo\n\nThree", again(8, "One\n\nTwo\n\nThree").trim())
}
