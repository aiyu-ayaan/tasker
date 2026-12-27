package com.aiyu.tasker.di

import android.content.Context
import androidx.core.content.edit
import com.aiyu.tasker.NodeServer
import com.aiyu.tasker.engine.seal.SealWords
import com.aiyu.tasker.engine.store.Storage
import com.aiyu.tasker.engine.store.Tasker
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.Shell
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import okhttp3.OkHttpClient
import java.io.File
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object AppModule {
    @Provides @Singleton
    fun client(): OkHttpClient = OkHttpClient()

    /** Private to the app and left out of backups (`allowBackup`): the session lies here. */
    @Provides @Singleton
    fun storage(@ApplicationContext context: Context): Storage = object : Storage {
        private val prefs = context.getSharedPreferences("tasker", Context.MODE_PRIVATE)
        override fun get(key: String): String? = prefs.getString(key, null)
        override fun put(key: String, value: String?) = prefs.edit { if (value == null) remove(key) else putString(key, value) }
        override fun shut(data: ByteArray) = DeviceKey.shut(data)
        override fun open(data: ByteArray) = DeviceKey.open(data)
    }

    /** One for the process: it holds the connection and survives turning the phone. */
    @Provides @Singleton
    fun tasker(@ApplicationContext context: Context, storage: Storage, client: OkHttpClient): Tasker {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        return Tasker(
            storage, scope, client,
            SealWords(
                locked = context.getString(R.string.seal_locked), copy = context.getString(R.string.seal_copy), drawing = context.getString(R.string.seal_drawing),
                needsKey = context.getString(R.string.seal_needs_key), changed = context.getString(R.string.seal_changed),
            ),
            // Neither in backups nor taken along to another phone.
            File(context.noBackupFilesDir, "copy"),
            NodeServer(context, scope),
        ).also { it.start() }
    }

    @Provides @Singleton
    fun shell(tasker: Tasker): Shell = Shell(tasker)
}
