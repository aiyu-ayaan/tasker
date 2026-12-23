package com.aiyu.tasker.engine.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppUpdateTest {
    private fun release(version: String, file: String, from: String = "https://github.com/$REPOSITORY/releases/download/") =
        """{"tag_name":"v$version","assets":[{"name":"$file","browser_download_url":"$from$file"}],"draft":false}"""

    private val all = listOf(release("0.0.2-alpha.1", "a.apk"), release("0.0.1", "b.apk"), release("0.0.1-beta.2", "c.apk"), release("0.0.3", "d.AppImage"))
        .joinToString(",", "[", "]")

    @Test
    fun `das neueste Release des Kanals mit einem APK`() {
        assertEquals("0.0.2-alpha.1", pickUpdate(all, "0.0.1-alpha.1", UpdateChannel.Alpha)?.version)
        assertEquals("0.0.1", pickUpdate(all, "0.0.1-beta.2", UpdateChannel.Beta)?.version)
        assertNull(pickUpdate(all, "0.0.1", UpdateChannel.Stable))
        assertNull(pickUpdate(all, "unbekannt", UpdateChannel.Alpha))
    }

    @Test
    fun `Dateien von anderswo zählen nicht`() {
        assertNull(pickUpdate("[${release("9.0.0", "x.apk", "https://example.com/")}]", "0.0.1", UpdateChannel.Stable))
    }

    @Test
    fun `Kanal eines Builds`() {
        assertEquals(UpdateChannel.Alpha, channelOf("0.0.1-alpha.1"))
        assertEquals(UpdateChannel.Stable, channelOf("1.2.3"))
    }
}
