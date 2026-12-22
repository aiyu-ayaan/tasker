package com.aiyu.tasker.engine.logic

import java.net.URLDecoder

private val DEEPLINK = Regex("""^web\+tasker:(?://)?([^/?#]+)/([^/?#]+)/?$""", RegexOption.IGNORE_CASE)
private val PART = Regex("""^[A-Za-z0-9_-]{1,64}$""")

/** `web+tasker://<project>/<id>` as those two parts; `null` if it is anything else. */
fun deepLinkPath(link: String): Pair<String, String>? {
    val m = DEEPLINK.find(link) ?: return null
    val (project, id) = m.groupValues.drop(1).map { part ->
        runCatching { URLDecoder.decode(part.replace("+", "%2B"), "UTF-8") }.getOrNull()?.takeIf(PART::matches) ?: return null
    }
    return project to id
}
