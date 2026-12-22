package com.aiyu.tasker.engine.logic

import com.aiyu.tasker.engine.model.*

/** Port of `src/shared/workspace.ts`; the lookups there keep their names. */
class Workspace(data: Bootstrap) {
    val projects: List<Project> = data.projects
}
