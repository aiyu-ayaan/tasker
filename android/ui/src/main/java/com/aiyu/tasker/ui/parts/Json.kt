package com.aiyu.tasker.ui.parts

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

fun fields(vararg pairs: Pair<String, JsonElement>): JsonObject = JsonObject(mapOf(*pairs))
