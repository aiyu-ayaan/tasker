package com.aiyu.tasker.engine.seal

import com.aiyu.tasker.engine.logic.refsIn
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The text of encrypted projects, exactly as in `src/shared/sealed.ts`, where the format is explained:
 * `tsk1.<project>.<iv and ciphertext>{<references>}`.
 */

private const val MARK = "tsk1."
private const val IV = 12
private const val KEY = 32
/** The shortest sealed text: an iv, a letter and the check of AES-GCM. */
private const val MIN_DATA = 38

private val random = SecureRandom()
private val encoder = Base64.getUrlEncoder().withoutPadding()

internal fun toBase64Url(b: ByteArray): String = encoder.encodeToString(b)
/** Throws `IllegalArgumentException` if it is none. */
internal fun fromBase64Url(s: String): ByteArray = Base64.getUrlDecoder().decode(s)

internal fun newKey(): ByteArray = ByteArray(KEY).also(random::nextBytes)

/** A key ready for use. `mac` is only for labels, see [sealName]. */
internal class SealKey(val raw: ByteArray) {
    val aes: SecretKeySpec
    private val mac: SecretKeySpec

    init {
        // HKDF with SHA-256 and no salt, one block long.
        val prk = SecretKeySpec(hmac(SecretKeySpec(ByteArray(KEY), HMAC), raw), HMAC)
        fun derive(info: String) = hmac(prk, info.toByteArray() + 1)
        aes = SecretKeySpec(derive("tasker.aes"), "AES")
        mac = SecretKeySpec(derive("tasker.mac"), HMAC)
    }

    fun sign(data: ByteArray): ByteArray = hmac(mac, data)

    private companion object {
        const val HMAC = "HmacSHA256"
        fun hmac(key: SecretKeySpec, data: ByteArray): ByteArray = Mac.getInstance(HMAC).apply { init(key) }.doFinal(data)
    }
}

private fun cipher(mode: Int, key: SealKey, about: String, iv: ByteArray, data: ByteArray, from: Int = 0): ByteArray =
    Cipher.getInstance("AES/GCM/NoPadding").run {
        init(mode, key.aes, GCMParameterSpec(128, iv))
        updateAAD(about.toByteArray())
        doFinal(data, from, data.size - from)
    }

/** `about` is not stored. Opening needs the same, so nothing can be passed off as something else. */
internal fun sealBytes(key: SealKey, about: String, data: ByteArray, iv: ByteArray = ByteArray(IV).also(random::nextBytes)): ByteArray =
    iv + cipher(Cipher.ENCRYPT_MODE, key, about, iv, data)

/** Throws if the key is another one or the data was changed. */
internal fun openBytes(key: SealKey, about: String, data: ByteArray): ByteArray {
    require(data.size > IV) { "too short" }
    return cipher(Cipher.DECRYPT_MODE, key, about, data.copyOf(IV), data, IV)
}

/* ------------------------------------------------------ Pictures and files */

private val FILE_MARK = Regex("""^tskb1\.([A-Za-z0-9_-]{1,64})\.""")

/** The project bytes are sealed for, or `null` if they are readable. */
internal fun bytesSealedFor(b: ByteArray): String? = FILE_MARK.find(String(b, 0, minOf(b.size, 72), Charsets.ISO_8859_1))?.groupValues?.get(1)

internal fun sealFile(key: SealKey, project: String, data: ByteArray): ByteArray = "tskb1.$project.".toByteArray() + sealBytes(key, "file.$project", data)

/** Throws if the key is another one or the data was changed. */
internal fun openFile(key: SealKey, project: String, data: ByteArray): ByteArray =
    openBytes(key, "file.$project", data.copyOfRange("tskb1.$project.".length, data.size))

/** In place of the plain hash of a picture: the server still finds duplicates, but cannot recognise a picture it knows. */
internal fun sealedHash(key: SealKey, project: String, data: ByteArray): String {
    val plain = toBase64Url(MessageDigest.getInstance("SHA-256").digest(data))
    return "b" + toBase64Url(key.sign("image.$project\n$plain".toByteArray())).take(24)
}

/* -------------------------------------------------------------------- Text */

private class Token(val from: Int, val to: Int, val project: String, val data: String, val references: String)

private fun Char.isPlain() = this in 'a'..'z' || this in 'A'..'Z' || this in '0'..'9' || this == '_' || this == '-'

/** By hand: the regular expressions of Android give up on texts this long. */
private fun tokenAt(s: String, at: Int): Token? {
    fun end(from: Int): Int { var i = from; while (i < s.length && s[i].isPlain()) i++; return i }
    val id = at + MARK.length
    val dot = end(id)
    if (dot - id !in 1..64 || s.getOrNull(dot) != '.') return null
    val open = end(dot + 1)
    if (open - dot - 1 < MIN_DATA || s.getOrNull(open) != '{') return null
    val close = s.indexOfAny(charArrayOf('{', '}'), open + 1)
    if (close < 0 || s[close] != '}') return null
    return Token(at, close + 1, s.substring(id, dot), s.substring(dot + 1, open), s.substring(open + 1, close))
}

private fun tokens(s: String): List<Token> = buildList {
    var at = s.indexOf(MARK)
    while (at >= 0) {
        val t = tokenAt(s, at)
        if (t != null) add(t)
        at = s.indexOf(MARK, t?.to ?: (at + 1))
    }
}

internal fun hasSealed(s: String): Boolean = MARK in s

/** The project a string is sealed for, or `null` if any of it is readable. */
internal fun sealedFor(s: String): String? = if (s.startsWith(MARK)) tokenAt(s, 0)?.takeIf { it.to == s.length }?.project else null

private val IMAGE = Regex("""/api/bilder/([A-Za-z0-9_-]+)""")
private val FILE = Regex("""/api/files/[A-Za-z0-9_-]+(?:\.[a-z0-9]{1,8})?""")
private val MOVED = Regex("""^!\[]\(/api/bilder/([A-Za-z0-9_-]+)\)$""")
private fun imagesIn(s: String): List<String> = IMAGE.findAll(s).map { it.groupValues[1] }.distinct().toList()

/** The pictures come first and in their order: opening finds by it which one was replaced. */
private fun referencesOf(s: String): String =
    (imagesIn(s).map { "![](/api/bilder/$it)" } + FILE.findAll(s).map { it.value }.distinct() + refsIn(s).distinct().map { "$$it" }).joinToString("|")

/** Nothing stays nothing: an empty text has no content to hide, and the server may see that it is empty. */
internal fun sealText(key: SealKey, project: String, s: String): String =
    if (s.isEmpty()) s else "$MARK$project.${toBase64Url(sealBytes(key, "text.$project", s.toByteArray()))}{${referencesOf(s)}}"

/** For labels: the same one is always the same sealed string, because the server compares them. */
internal fun sealName(key: SealKey, project: String, s: String): String {
    if (s.isEmpty()) return s
    val iv = key.sign("$project\n$s".toByteArray()).copyOf(IV)
    return "$MARK$project.${toBase64Url(sealBytes(key, "text.$project", s.toByteArray(), iv))}{}"
}

/** The server gave a picture another address (a copy), or removed it for good. */
private fun followImages(text: String, references: String, removed: String): String {
    var s = text
    val now = references.split('|')
    val moved = HashMap<String, String>()
    imagesIn(s).forEachIndexed { i, id ->
        val next = MOVED.find(now.getOrElse(i) { "" })?.groupValues?.get(1)
        if (next == null) s = s.replace(Regex("""!\[[^\]]*]\(\s*/api/bilder/$id(?![A-Za-z0-9_-])[^)]*\)""")) { removed }
        else if (next != id) moved[id] = next
    }
    return if (moved.isEmpty()) s else s.replace(IMAGE) { m -> moved[m.groupValues[1]]?.let { "/api/bilder/$it" } ?: m.value }
}

private fun openOne(key: SealKey, t: Token, removed: String): String =
    followImages(openBytes(key, "text.${t.project}", fromBase64Url(t.data)).decodeToString(throwOnInvalidSequence = true), t.references, removed)

/** One sealed text, or an empty one. Throws if it cannot be opened: for whoever is going to store it again. */
internal fun openWhole(key: SealKey, project: String, s: String, removed: String): String {
    if (s.isEmpty()) return s
    val t = if (s.startsWith(MARK)) tokenAt(s, 0) else null
    require(t != null && t.to == s.length && t.project == project) { "not sealed for this project" }
    return openOne(key, t, removed)
}

/** Opens everything sealed in a string. Without a key, or with a wrong one, `locked` stands there instead. */
internal fun openText(s: String, keyOf: (String) -> SealKey?, locked: String, removed: String): String {
    val all = tokens(s)
    if (all.isEmpty()) return s
    val out = StringBuilder()
    var at = 0
    for (t in all) {
        out.append(s, at, t.from).append(keyOf(t.project)?.let { runCatching { openOne(it, t, removed) }.getOrNull() } ?: locked)
        at = t.to
    }
    return out.append(s, at, s.length).toString()
}

/** The first text in `s` sealed for `project`, to try a key on. */
internal fun sampleOf(s: String, project: String): String? {
    var at = s.indexOf("$MARK$project.")
    while (at >= 0) {
        tokenAt(s, at)?.let { return s.substring(it.from, it.to) }
        at = s.indexOf("$MARK$project.", at + 1)
    }
    return null
}

/* -------------------------------------------------------------------- Keys */

/** Without I, L, O and U: easy to mistake when written down. */
private const val LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
private const val CHECK = 3
private const val GROUP = 4

private fun checkOf(raw: ByteArray) = MessageDigest.getInstance("SHA-256").digest(raw).copyOf(CHECK)

/** A key to write down: 14 groups of four, with a check for typing errors. */
internal fun showKey(raw: ByteArray): String =
    (raw + checkOf(raw)).joinToString("") { (it.toInt() and 0xff).toString(2).padStart(8, '0') }
        .chunked(5) { LETTERS[it.toString().toInt(2)] }.joinToString("").chunked(GROUP).joinToString("-")

/** `null`: mistyped or incomplete. */
internal fun readKey(shown: String): ByteArray? {
    val letters = shown.uppercase().filterNot { it.isWhitespace() || it == '-' }.replace('I', '1').replace('L', '1').replace('O', '0')
    if (letters.length != (KEY + CHECK) * 8 / 5 || letters.any { it !in LETTERS }) return null
    val all = letters.map { LETTERS.indexOf(it).toString(2).padStart(5, '0') }.joinToString("").chunked(8) { it.toString().toInt(2).toByte() }.toByteArray()
    val raw = all.copyOf(KEY)
    return raw.takeIf { checkOf(it).contentEquals(all.copyOfRange(KEY, all.size)) }
}

/** A project key as the server may keep it: only the account key opens it. */
internal fun wrapKey(account: SealKey, project: String, raw: ByteArray): String = toBase64Url(sealBytes(account, "key.$project", raw))
/** Throws if it was wrapped with another account key. */
internal fun unwrapKey(account: SealKey, project: String, wrapped: String): ByteArray = openBytes(account, "key.$project", fromBase64Url(wrapped))
