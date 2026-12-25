package com.aiyu.tasker.engine.model

import com.aiyu.tasker.engine.logic.notePath
import kotlinx.serialization.Serializable

/* What AI agents may do. The same rules as in `src/shared/agents.ts`. */

val CAPS = listOf("read", "create", "edit", "delete")

/** In the order of the choices. */
val PRESETS = linkedMapOf(
    "none" to emptyList(),
    "read" to listOf("read"),
    "add" to listOf("read", "create"),
    "write" to listOf("read", "create", "edit"),
    "all" to CAPS,
)

/** In one order; anything includes reading. */
fun tidyCaps(caps: Collection<String>): List<String> = CAPS.filter { it in caps }.let { if (it.isEmpty() || "read" in it) it else listOf("read") + it }

/** `null`: a mix of one's own. */
fun presetOf(caps: Collection<String>): String? = tidyCaps(caps).let { own -> PRESETS.entries.firstOrNull { it.value == own }?.key }

@Serializable
data class AgentConnection(
    val id: String,
    val name: String = "",
    val hint: String = "",
    val createdAt: String = "",
    val lastUsedAt: String? = null,
    /** For projects without an entry; `null` follows the default of the person. */
    val access: List<String>? = null,
    val mayCreateProjects: Boolean = false,
    val grants: Map<String, List<String>> = emptyMap(),
)

@Serializable
data class AgentRequest(
    val id: String,
    val tokenId: String,
    /** As the agent named it, or empty. */
    val project: String = "",
    val caps: List<String> = emptyList(),
    val createProjects: Boolean = false,
    val reason: String = "",
    val state: String = "pending",
)

@Serializable
data class AgentSettings(
    val default: List<String> = emptyList(),
    val connections: List<AgentConnection> = emptyList(),
    val requests: List<AgentRequest> = emptyList(),
) {
    val pending: List<AgentRequest> get() = requests.filter { it.state == "pending" }

    /** What counts for a project without an entry of its own: that of the nearest one above, else the rest. */
    fun inherited(projects: List<Project>, of: AgentConnection, projectId: String): List<String> =
        notePath(projects, projectId).dropLast(1).asReversed().firstNotNullOfOrNull { of.grants[it.id] } ?: of.access ?: default
}
