package com.aiyu.tasker.engine.seal

import com.aiyu.tasker.engine.net.ApiException
import com.aiyu.tasker.engine.net.Http
import com.aiyu.tasker.engine.net.obj
import com.aiyu.tasker.engine.net.part
import com.aiyu.tasker.engine.store.Storage
import kotlinx.serialization.json.*
import java.util.concurrent.ConcurrentHashMap

/** `None`: never set up. `Locked`: set up, but this device does not have the key. */
enum class KeyState { None, Locked, Ready }

/**
 * The keys of a person on this device, port of `src/client/keyring.ts`. The account key opens the keys of the projects,
 * which the server keeps wrapped. It never leaves the device; the person has it written down.
 */
internal class Keyring(private val http: Http, private val sealer: Sealer, private val storage: Storage) {
    private class Stored(val proof: String?, val keys: Map<String, String>)

    /** Of keys that came with a link and have yet to show that they are the right ones. */
    private val fresh = ConcurrentHashMap<String, String>()

    private fun accountAt(user: String) = "accountKey.$user"
    /** Of keys that came with a link and opened something. */
    private fun linkAt(project: String) = "linkKey.$project"

    private fun proofOf(account: SealKey) = toBase64Url(account.sign("account".toByteArray()))

    private suspend fun stored(): Stored = http.send("GET", "/api/keys").jsonObject.let { o ->
        Stored(o["proof"].string(), (o["keys"] as? JsonObject).orEmpty().mapValues { it.value.jsonPrimitive.content })
    }

    /** The account key if this device has the one the server knows. */
    private fun accountOf(user: String, now: Stored): SealKey? =
        storage.get(accountAt(user))?.let { SealKey(fromBase64Url(it)) }?.takeIf { proofOf(it) == now.proof }

    /** `fragment`: what stands behind `#` in a link. */
    fun takeLinkKeys(fragment: String?) {
        for (one in fragment?.takeIf { it.startsWith("key=") }?.substring(4)?.split(',').orEmpty()) {
            val (project, key) = one.split('.').takeIf { it.size == 2 } ?: continue
            fresh[project] = key
        }
    }

    /** What a link to these projects needs behind it. Everything here must have a key, else whoever gets it sees nothing. */
    fun linkWith(projects: Collection<String>): String =
        if (projects.isEmpty()) "" else projects.mapNotNull { p -> sealer.keyOf(p)?.let { "$p.${toBase64Url(it.raw)}" } }.joinToString(",", "#key=")

    /** Brings the keys for what just came and is still closed. `raw`: the answer as it came. */
    suspend fun unlock(user: String?, raw: String) {
        for (project in sealer.locked) {
            val sample = sampleOf(raw, project)
            for (saved in listOfNotNull(fresh[project], storage.get(linkAt(project)))) {
                if (sample == null) continue
                // It may be of another project or time, or cut off when it was copied.
                val key = runCatching { SealKey(fromBase64Url(saved)).also { openWhole(it, project, sample, "") } }.getOrNull() ?: continue
                sealer.setKey(project, key)
                storage.put(linkAt(project), saved)
                break
            }
            fresh.remove(project)
        }
        if (user != null) load(user)
    }

    /** Brings the keys of all projects from the server. */
    suspend fun load(user: String): KeyState {
        val now = stored()
        if (now.proof == null) return KeyState.None
        val account = accountOf(user, now) ?: return KeyState.Locked
        for ((project, wrapped) in now.keys) {
            // One that is damaged stays closed, the others open.
            if (sealer.keyOf(project) == null) runCatching { SealKey(unwrapKey(account, project, wrapped)) }.onSuccess { sealer.setKey(project, it) }
        }
        // Keys that came with a link before this account had one of its own.
        for (project in sealer.projects) {
            val saved = storage.get(linkAt(project)) ?: continue
            try {
                if (project !in now.keys) http.send("PUT", "/api/keys/${part(project)}", obj("proof" to now.proof, "wrapped" to wrapKey(account, project, fromBase64Url(saved))))
                storage.put(linkAt(project), null)
            } catch (_: ApiException) {
                // Not shared with the account, only opened by its link: the key stays on this device.
            }
        }
        return KeyState.Ready
    }

    /** The first time: makes the account key. The person has to write down what comes back. */
    suspend fun create(user: String): String {
        val raw = newKey()
        http.send("PUT", "/api/keys", obj("was" to null, "proof" to proofOf(SealKey(raw)), "keys" to JsonObject(emptyMap())))
        storage.put(accountAt(user), toBase64Url(raw))
        return showKey(raw)
    }

    /** To write it down again; `null` if this device does not have it. */
    fun recoveryKey(user: String): String? = storage.get(accountAt(user))?.let { showKey(fromBase64Url(it)) }

    /** On another device: `false` if it is mistyped or belongs to another account. */
    suspend fun enter(user: String, shown: String): Boolean {
        val raw = readKey(shown) ?: return false
        if (proofOf(SealKey(raw)) != stored().proof) return false
        storage.put(accountAt(user), toBase64Url(raw))
        load(user)
        return true
    }
}
