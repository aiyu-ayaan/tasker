package com.aiyu.tasker.engine.store

import com.aiyu.tasker.engine.logic.Workspace
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.net.json
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

/** Where the objects of a kind lie in the data, and how they are read. */
internal class Kind<T : Entity>(
    private val type: KSerializer<T>,
    val of: (Bootstrap) -> List<T>,
    private val with: Bootstrap.(List<T>) -> Bootstrap,
) {
    fun find(b: Bootstrap, id: String): T? = of(b).find { it.id == id }
    fun read(e: JsonElement): T = json.decodeFromJsonElement(type, e)
    fun fields(x: Entity): JsonObject = @Suppress("UNCHECKED_CAST") json.encodeToJsonElement(type, x as T).jsonObject
    fun changed(x: Entity, changes: Map<String, JsonElement>): T = read(JsonObject(fields(x) + changes))

    fun put(b: Bootstrap, x: Entity): Bootstrap {
        @Suppress("UNCHECKED_CAST") val new = x as T
        val list = of(b)
        return b.with(if (list.any { it.id == new.id }) list.map { if (it.id == new.id) new else it } else list + new)
    }
    fun drop(b: Bootstrap, id: String): Bootstrap = b.with(of(b).filter { it.id != id })
}

internal val KINDS: Map<String, Kind<*>> = mapOf(
    "task" to Kind(Task.serializer(), Bootstrap::tasks) { copy(tasks = it) },
    "milestone" to Kind(Milestone.serializer(), Bootstrap::milestones) { copy(milestones = it) },
    "release" to Kind(Release.serializer(), Bootstrap::releases) { copy(releases = it) },
    "stage" to Kind(ReleaseStage.serializer(), Bootstrap::stages) { copy(stages = it) },
    "heading" to Kind(ReleaseHeading.serializer(), Bootstrap::headings) { copy(headings = it) },
    "project" to Kind(Project.serializer(), Bootstrap::projects) { copy(projects = it) },
    "group" to Kind(Group.serializer(), Bootstrap::groups) { copy(groups = it) },
    "mark" to Kind(Mark.serializer(), Bootstrap::marks) { copy(marks = it) },
    "pillar" to Kind(Pillar.serializer(), Bootstrap::pillars) { copy(pillars = it) },
    "term" to Kind(Term.serializer(), Bootstrap::terms) { copy(terms = it) },
    "catalog" to Kind(Catalog.serializer(), Bootstrap::catalogs) { copy(catalogs = it) },
    "note" to Kind(Note.serializer(), Bootstrap::notes) { copy(notes = it) },
)

internal fun TaskerState.withBoot(b: Bootstrap): TaskerState = copy(boot = b, ws = Workspace(b))
