package com.aiyu.tasker.engine.canvas

import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.live.Person
import com.aiyu.tasker.engine.net.json
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import kotlin.math.roundToLong

/**
 * Where the others are on a canvas, and what they are drawing right now. It travels as the cursor in the room the canvas
 * has on the live server, sealed in an encrypted project. What is finished comes as a change like any other.
 * Port of `src/client/canvas/others.ts`.
 */
class Sign(val at: Pt?, val id: String?, val ink: Ink?)

/** The live server takes 4000 bytes, sealed as they are. */
private const val MOST = 190
private val ITEM = Regex("i[\\w-]{12}")

/** With so few points that it fits; the whole stroke arrives once it is finished. */
private fun thin(ink: Ink): Ink {
    val p = ink.points
    if (p.size <= MOST) return ink
    val step = (1 until p.size).sumOf { dist(p[it - 1], p[it]) } / (MOST - 10)
    return ink.with(even(p, step, step / 4))
}
internal fun writeSign(s: Sign): String = buildJsonObject {
    s.at?.let { put("p", JsonArray(listOf(JsonPrimitive(it.x.roundToLong()), JsonPrimitive(it.y.roundToLong())))) }
    if (s.ink != null) { put("i", s.id); put("s", json.parseToJsonElement(writeItem(thin(s.ink)))) }
}.toString()

/** Comes from other people's devices, so nothing in it is taken as given. */
internal fun readSign(said: String): Sign? = runCatching {
    val o = json.parseToJsonElement(said).jsonObject
    val p = (o["p"] as? JsonArray)?.map { it.jsonPrimitive.double }?.takeIf { it.size == 2 && it.all { v -> v in -1e8..1e8 } }
    val id = (o["i"] as? JsonPrimitive)?.contentOrNull?.takeIf(ITEM::matches)
    Sign(p?.let { Pt(it[0], it[1]) }, id, if (id == null) null else o["s"]?.let { readItem(it.toString()) } as? Ink)
}.getOrNull()

/** [seal], [open]: with the key of the project, or as it is. `null`: there is no key. Runs on one thread. */
class Others internal constructor(
    private val page: LivePage, private val doc: CanvasDoc, scope: CoroutineScope,
    private val seal: (String) -> String?, private val open: (String) -> String?, private val changed: () -> Unit,
) {
    private class Stroke(val ink: Ink, val from: Int, val until: Long)
    private val scope = CoroutineScope(scope.coroutineContext + SupervisorJob(scope.coroutineContext[Job]))
    private val strokes = LinkedHashMap<String, Stroke>()
    private val heard = HashMap<Int, String?>()
    private val places = HashMap<Int, Pt>()
    private var people: List<Person> = emptyList()
    private var mine = Sign(null, null, null)
    private var telling: Job? = null

    init { this.scope.launch { page.state.collect { hear(it.people) } } }

    /** Everybody whose pointer is on the canvas. */
    val here: List<Pair<Person, Pt>> get() = people.mapNotNull { p -> places[p.id]?.let { p to it } }
    fun placeOf(person: Int): Pt? = places[person]
    /** What the others are drawing. */
    val drawing: List<Ink> get() {
        val now = System.currentTimeMillis()
        strokes.entries.removeAll { (id, s) -> id in doc.items || s.until < now }
        return strokes.values.map { it.ink }
    }

    fun point(at: Pt?) = tell(Sign(at, mine.id, mine.ink))
    fun stroke(id: String, ink: Ink?) = tell(Sign(mine.at, id.takeIf { ink != null }, ink))
    private fun tell(s: Sign) {
        mine = s
        if (telling == null) telling = scope.launch {
            delay(SEND_MS)
            telling = null
            page.setPlace(if (mine.at == null && mine.ink == null) null else seal(writeSign(mine)))
        }
    }
    fun leave() {
        scope.cancel()
        page.setPlace(null)
        page.leave()
    }

    private fun hear(now: List<Person>) {
        people = now
        val ids = now.mapTo(HashSet()) { it.id }
        for (p in now) {
            if (p.id in heard && heard[p.id] == p.at) continue
            heard[p.id] = p.at
            take(p.id, p.at?.let(open)?.let(::readSign))
        }
        for (id in heard.keys.toList()) if (id !in ids) { heard.remove(id); take(id, null) }
        changed()
    }
    private fun take(person: Int, sign: Sign?) {
        if (sign?.at != null) places[person] = sign.at else places.remove(person)
        val end = System.currentTimeMillis() + STAYS_MS
        for ((id, s) in strokes.toList()) if (s.from == person && id != sign?.id && s.until == Long.MAX_VALUE) strokes[id] = Stroke(s.ink, person, end)
        if (sign?.id != null && sign.ink != null && sign.id !in doc.items) strokes[sign.id] = Stroke(sign.ink, person, Long.MAX_VALUE)
        // One that never came as a change, because it was refused or taken back.
        if (strokes.isNotEmpty()) scope.launch { delay(STAYS_MS + 50); changed() }
    }

    private companion object {
        const val SEND_MS = 90L
        /** A finished stroke is still shown until it has come as a change, but no longer than this. */
        const val STAYS_MS = 4_000L
    }
}
