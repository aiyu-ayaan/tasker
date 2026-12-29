package com.aiyu.tasker.library

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.engine.logic.TreeNode
import com.aiyu.tasker.engine.logic.noteTree
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.TaskerState
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.Layer.SettingsPart.Part
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*

private val PresetNames = mapOf("none" to R.string.agents_none, "read" to R.string.agents_read, "add" to R.string.agents_add, "write" to R.string.agents_write, "all" to R.string.agents_all)
private val CapNames = mapOf("read" to R.string.cap_read, "create" to R.string.cap_create, "edit" to R.string.cap_edit, "delete" to R.string.cap_delete)

@Composable
private fun nameOf(caps: List<String>): String =
    presetOf(caps)?.let { stringResource(PresetNames.getValue(it)) } ?: caps.mapNotNull { CapNames[it] }.map { stringResource(it) }.joinToString()

/** Every project with how deep it lies. */
private fun rows(nodes: List<TreeNode<Project>>, depth: Int = 0): List<Pair<Project, Int>> = nodes.flatMap { listOf(it.note to depth) + rows(it.kids, depth + 1) }

/**
 * A preset, or any mix. [follows]: what counts without a choice here, which is then one of the choices.
 * [now] is read inside the menu, so that its ticks follow while it stays open.
 */
@Composable
private fun Access(title: String, now: @Composable () -> List<String>?, enabled: Boolean, follows: String? = null, set: (List<String>?) -> Unit) {
    val shell = LocalShell.current
    val label = now()?.let { nameOf(it) } ?: follows.orEmpty()
    FilledTonalButton({
        shell.menu(title) {
            val caps = now()
            listOfNotNull(follows?.let { MenuItem.Entry(it, check = caps == null) { set(null) } }) +
                PRESETS.map { (id, all) -> MenuItem.Entry(stringResource(PresetNames.getValue(id)), check = caps != null && presetOf(caps) == id) { set(all) } } +
                MenuItem.Line +
                CAPS.map { c ->
                    val on = caps != null && c in caps
                    // Reading goes last: everything else includes it.
                    MenuItem.Entry(stringResource(CapNames.getValue(c)), check = on, enabled = c != "read" || caps.orEmpty().size < 2, keep = true) { set(tidyCaps(if (on) caps.orEmpty() - c else caps.orEmpty() + c)) }
                }
        }
    }, enabled = enabled) { Text(label, Modifier.weight(1f, fill = false)); Icon(Icons.Rounded.ArrowDropDown, null) }
}

@Composable
private fun Line(title: String, depth: Int = 0, control: @Composable () -> Unit) = FlowRow(Modifier.fillMaxWidth().padding(start = 16.dp * depth.coerceAtMost(5)), Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
    // A button that does not fit beside its title goes below it, instead of being squeezed.
    Text(title, Modifier.padding(end = 12.dp)); control()
}

/** What the AI agents of a person may do: their requests, the default, and each connection project by project. */
@Composable
internal fun Agents(state: TaskerState, settings: AgentSettings) {
    val t = LocalShell.current.tasker
    val shell = LocalShell.current
    val d = rememberDoing()
    val copy = rememberCopy()
    var name by kept(Part.Tokens, "name", "")
    var fresh by kept<String?>(Part.Tokens, "fresh", null)
    val projects = state.boot?.projects.orEmpty()
    val tree = remember(projects) { rows(noteTree(projects)) }
    LaunchedEffect(Unit) { d.run { t.loadAgents(true); null } }
    fun act(what: suspend () -> Unit) = d.run { what(); null }
    @Composable fun now(): AgentSettings = shell.tasker.state.collectAsState().value.agents ?: settings

    d.Say()
    for (r in settings.pending) key(r.id) { Request(r, settings.connections.firstOrNull { it.id == r.tokenId }, tree, d.busy, { act { t.denyAgent(r.id); t.count("agent_request_decided", mapOf("approved" to false)) } }) { id, caps -> act { t.approveAgent(r.id, id, caps); t.count("agent_request_decided", mapOf("approved" to true)) } } }

    Block(stringResource(R.string.agents_default)) {
        Text(stringResource(R.string.agents_default_hint), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        Access(stringResource(R.string.agents_default), { now().default }, !d.busy) { act { t.setAgentDefault(it.orEmpty()) } }
    }

    for (a in settings.connections) key(a.id) {
        var open by kept(Part.Tokens, "open ${a.id}", false)
        @Composable fun own(): AgentConnection = now().connections.firstOrNull { it.id == a.id } ?: a
        Block(null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text(a.name, style = MaterialTheme.typography.titleMedium); Text(a.hint + (a.lastUsedAt?.let { ", " + stringResource(R.string.last_used, dateOf(it)) } ?: ""), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium) }
                val revoke = stringResource(R.string.agents_revoke)
                IconButton({ shell.menu(a.name) { listOf(MenuItem.Entry(revoke, { Icon(Icons.Rounded.Delete, null) }, danger = true) { act { t.api.revokeToken(a.id); t.loadAgents(true) } }) } }) { Icon(Icons.Rounded.MoreVert, stringResource(R.string.revoke, a.name)) }
            }
            val others = stringResource(R.string.agents_others)
            Line(others) { Access(others, { own().access }, !d.busy, stringResource(R.string.agents_like_default, nameOf(settings.default))) { act { t.setAgentAccess(a.id, it) } } }
            ListItem(
                { Text(stringResource(R.string.agents_create)) }, Modifier.toggleable(a.mayCreateProjects, enabled = !d.busy, role = Role.Switch) { act { t.setAgentCreates(a.id, it) } },
                supportingContent = { Text(stringResource(R.string.agents_create_hint)) }, trailingContent = { Switch(a.mayCreateProjects, null) }, colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
            TextButton({ open = !open }) { Text(stringResource(R.string.agents_projects)); Icon(if (open) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null) }
            if (open) for ((p, depth) in tree) key(p.id) {
                Line(p.name, depth) { Access(p.name, { own().grants[p.id] }, !d.busy, stringResource(R.string.agents_not_set, nameOf(settings.inherited(projects, a, p.id)))) { act { t.setAgentGrant(a.id, p.id, it) } } }
            }
        }
    }

    Block(stringResource(R.string.agents_connect)) {
        Text(stringResource(R.string.agents_connect_hint), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        fresh?.let { token ->
            Text(stringResource(R.string.token_once), color = MaterialTheme.colorScheme.tertiary)
            Row(verticalAlignment = Alignment.CenterVertically) { Text(token, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall); IconButton({ copy(token) }) { Icon(Icons.Rounded.ContentCopy, stringResource(R.string.copy)) } }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(name, { name = it }, Modifier.weight(1f), placeholder = { Text(stringResource(R.string.token_name)) }, singleLine = true, shape = MaterialTheme.shapes.medium)
            FilledTonalButton({ act { fresh = t.api.createToken(name.trim()).token; name = ""; t.loadAgents(true) } }, enabled = !d.busy && name.isNotBlank()) { Text(stringResource(R.string.create)) }
        }
    }
}

/** The project is only guessed from the name: the person says which one it is. */
@Composable
private fun Request(r: AgentRequest, from: AgentConnection?, tree: List<Pair<Project, Int>>, busy: Boolean, deny: () -> Unit, approve: (String?, List<String>) -> Unit) {
    val shell = LocalShell.current
    var projectId by kept(Part.Tokens, "project ${r.id}", tree.firstOrNull { (p) -> p.id == r.project || p.name.trim().equals(r.project, ignoreCase = true) }?.first?.id)
    var chosen by kept<List<String>?>(Part.Tokens, "caps ${r.id}", null)
    // What it may do there already is not taken away by a yes to something else.
    val has = projectId?.let { from?.grants?.get(it) }
    val caps = chosen ?: tidyCaps(r.caps + has.orEmpty())
    val named = r.project.isNotEmpty()
    Block(from?.name) {
        if (named) Text(stringResource(R.string.agents_wants, nameOf(r.caps), r.project))
        if (r.createProjects) Text(stringResource(R.string.agents_wants_projects))
        Text(stringResource(R.string.agents_reason, r.reason), color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (named) {
            val which = stringResource(R.string.agents_which)
            Line(which) {
                OutlinedButton({ shell.menu(which) { tree.map { (p, depth) -> MenuItem.Entry("\u2003".repeat(depth) + p.name, { ProjectMark(p, 18.dp) }, check = p.id == projectId) { projectId = p.id } } } }, enabled = !busy) {
                    Text(tree.firstOrNull { it.first.id == projectId }?.first?.name ?: which, Modifier.weight(1f, fill = false)); Icon(Icons.Rounded.ArrowDropDown, null)
                }
            }
            val access = stringResource(R.string.agents_access)
            Line(access) { Access(access, { chosen ?: caps }, !busy) { chosen = it } }
            if (has != null) Small(stringResource(R.string.agents_has, nameOf(has)))
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End)) {
            OutlinedButton(deny, enabled = !busy) { Text(stringResource(R.string.agents_deny)) }
            Button({ approve(projectId.takeIf { named }, caps) }, enabled = !busy && (!named || projectId != null && caps.isNotEmpty())) { Text(stringResource(R.string.agents_approve)) }
        }
    }
}
