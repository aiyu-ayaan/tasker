package com.aiyu.tasker.di

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Log
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Seals with a key that lies in the keystore of the system: the app can use it, but nobody can read it out. */
internal object DeviceKey {
    private const val STORE = "AndroidKeyStore"
    private const val NAME = "copy"
    private const val IV = 12

    private fun find(): SecretKey? = KeyStore.getInstance(STORE).apply { load(null) }.getKey(NAME, null) as? SecretKey

    private fun make(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).run {
        init(
            KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build(),
        )
        generateKey()
    }

    private fun cipher() = Cipher.getInstance("AES/GCM/NoPadding")

    fun shut(data: ByteArray): ByteArray? = attempt { cipher().run { init(Cipher.ENCRYPT_MODE, find() ?: make()); iv + doFinal(data) } }
    fun open(data: ByteArray): ByteArray? = attempt { cipher().run { init(Cipher.DECRYPT_MODE, find()!!, GCMParameterSpec(128, data, 0, IV)); doFinal(data, IV, data.size - IV) } }

    /** Some devices have a broken keystore: then the app does without. */
    private fun attempt(what: () -> ByteArray): ByteArray? = runCatching(what).onFailure { Log.w("Tasker", "keystore", it) }.getOrNull()
}
