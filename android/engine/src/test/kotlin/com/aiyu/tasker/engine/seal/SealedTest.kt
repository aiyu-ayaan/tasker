package com.aiyu.tasker.engine.seal

import com.aiyu.tasker.engine.net.obj
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

/** The long strings were made by `src/shared/sealed.ts` with the same key: both have to write and read the same. */
class SealedTest {
    private val raw = ByteArray(32) { (it * 7).toByte() }
    private val key = SealKey(raw)
    private val label = "tsk1.prj_1.69arrbRZ8E_BQ-3vLmAinHo9gRHByfQXOrcDEA3_oD_2tvFkbRIOnA{}"

    @Test
    fun readsAndWritesWhatTheWebDoes() {
        assertEquals(label, sealName(key, "prj_1", "Grüße 🎯"))
        assertEquals("Grüße 🎯", openWhole(key, "prj_1", label, ""))
        val text = "See \$12\n\n![a](/api/bilder/b_1) ![b](/api/bilder/b_2) [f](/api/files/f_1.pdf) Grüße 🎯"
        val sealed = "tsk1.prj_1.Z503NrC08qtCu3EoGzOtA9hIsfLHGYxzE4cK7owpqCsNUdm5ai0HaGhVvKR5U4W391iGnt4uT9c1BzayhSchlXajTW7eVO4JWTEAptUULvYp_w5OPe91l36fXqxaDaMHf9KygYrk7ZtXB4RK2t1kQc7WfuqL{![](/api/bilder/b_1)|![](/api/bilder/b_2)|/api/files/f_1.pdf|\$12}"
        assertEquals(text, openWhole(key, "prj_1", sealed, ""))
        assertEquals("the same references", sealed.substringAfter('{'), sealText(key, "prj_1", text).substringAfter('{'))
        assertArrayEquals(byteArrayOf(1, 2, 3), openFile(key, "prj_1", fromBase64Url("dHNrYjEucHJqXzEu4S30hJcxnMJ_qYYzpE0883qnKDI5yaGr6okHk2bLuQ")))
        assertEquals("b9Q7rJsJU3gaFXj0LvMiyE9Vy", sealedHash(key, "prj_1", byteArrayOf(1, 2, 3)))
        assertEquals("003G-W58W-4CN3-2E1Z-8S6N-8PV2-D5R7-EZM5-HJ9S-N8D8-NYVB-VH6B-TBCJ-VZB0", showKey(raw))
        assertArrayEquals(raw, readKey("003G-W58W-4CN3-2E1Z-8S6N-8PV2-D5R7-EZM5-HJ9S-N8D8-NYVB-VH6B-TBCJ-VZB0".lowercase().replace("-", " ")))
        assertNull("mistyped", readKey("003G-W58W-4CN3-2E1Z-8S6N-8PV2-D5R7-EZM5-HJ9S-N8D8-NYVB-VH6B-TBCJ-VZB0".replaceFirst('3', '4')))
        assertArrayEquals(raw, unwrapKey(key, "prj_1", "79GTUgaU4AqS-Wvu92z1-egd6zUVYZiHyXc-sRtF5DWhievfxaSH1SpOntG2Yel3ZjoXNVk1bFbvwy17"))
        assertEquals("replaced and removed pictures", "See \$12\n\n![a](/api/bilder/b_9) GONE [f](/api/files/f_1.pdf) Grüße 🎯",
            openWhole(key, "prj_1", sealed.replace("b_1", "b_9").replace("![](/api/bilder/b_2)", ""), "GONE"))
    }

    @Test
    fun longAndMixedTexts() {
        val long = "tsk1. {x} long ".repeat(20_000)
        assertEquals(long, openWhole(key, "p", sealText(key, "p", long), ""))
        assertEquals("in Grüße 🎯, and [locked]", openText("in $label, and ${sealText(key, "p2", "x")}", { key.takeIf { _ -> it == "prj_1" } }, "[locked]", ""))
        assertTrue(runCatching { openWhole(SealKey(newKey()), "prj_1", label, "") }.isFailure)
    }

    @Test
    fun requestsLeaveSealedAndComeBackOpen() {
        val s = Sealer()
        s.learn(Json.parseToJsonElement("""{"projects":[{"id":"p1","sealed":true},{"id":"p2","sealed":false}],"tasks":[{"id":"t1","projectId":"p1"},{"id":"t2","projectId":"p2"}]}"""))
        assertEquals(setOf("p1"), s.locked)
        assertTrue(runCatching { s.seal("/api/kind/task", obj("projectId" to "p1", "title" to "secret")) }.isFailure)
        s.setKey("p1", key)
        fun both(path: String, body: JsonObject) {
            val sent = s.seal(path, body)
            assertFalse("$path: $sent", "secret" in sent.toString())
            assertEquals(body, s.open(sent))
        }
        both("/api/kind/task", obj("projectId" to "p1", "title" to "secret", "desc" to "", "tags" to listOf("a secret", "b"), "prio" to 1))
        both("/api/kind/task/t1", obj("version" to 1, "changes" to obj("title" to "secret", "status" to "done")))
        both("/api/kind/catalog", obj("projectId" to "p1", "name" to "secret", "columns" to listOf(obj("id" to "c", "name" to "secret")), "rows" to listOf(obj("id" to "r", "cells" to obj("c" to 1.5, "d" to "secret")))))
        both("/api/kind/project/p1", obj("version" to 1, "changes" to obj("labelCovers" to obj("secret" to "b1"))))
        both("/api/steps", obj("steps" to listOf(obj("op" to "patch", "kind" to "task", "id" to "t1", "changes" to obj("desc" to "secret")))))
        both("/api/bulk", obj("items" to listOf(obj("id" to "t1")), "action" to obj("type" to "tag", "tag" to "secret")))
        val open = obj("projectId" to "p2", "title" to "readable")
        assertEquals(open, s.seal("/api/kind/task", open))
        assertEquals(mapOf("t1" to "p2"), s.crossings("/api/move", obj("id" to "t1", "projectId" to "p2", "parentId" to null)))
        assertTrue(s.crossings("/api/move", obj("id" to "t1", "parentId" to null)).isEmpty())
    }
}
