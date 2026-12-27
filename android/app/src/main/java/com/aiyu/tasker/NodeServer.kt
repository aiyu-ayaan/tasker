package com.aiyu.tasker

import android.content.Context
import android.system.Os
import android.util.Log
import com.aiyu.tasker.engine.store.LocalServer
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.security.SecureRandom
import java.util.TimeZone
import java.util.zip.ZipInputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

private const val HOST = "127.0.0.1"

/** Runs the server in Node, as a process of its own that ends with the app. `scripts/android-server.mjs` packs both. */
class NodeServer(private val context: Context, private val scope: CoroutineScope) : LocalServer {
    private val native get() = File(context.applicationInfo.nativeLibraryDir)
    /** Not in backups: the session keys lie beside the database. */
    private val root = File(context.noBackupFilesDir, "server")
    private val lock = Mutex()
    private var keeper: Job? = null
    private var running: LocalServer.Running? = null
    @Volatile private var process: Process? = null

    override val available: Boolean by lazy { File(native, "libnode.so").exists() && runCatching { context.assets.open("server.zip").close() }.isSuccess }

    override suspend fun start(): LocalServer.Running = lock.withLock {
        running?.let { return it }
        val port = withContext(Dispatchers.IO) { unpack(); port() }
        val key = ByteArray(32).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }
        keeper = scope.launch { keep(port, key) }
        LocalServer.Running("http://$HOST:$port", key).also { running = it }
    }

    override fun stop() {
        keeper?.cancel()
        keeper = null
        running = null
        process?.destroy()
    }

    /** Android may end the process while the app lives on: then it starts again, with a pause if it does not hold. */
    private suspend fun keep(port: Int, key: String) {
        var wait = 500L
        while (true) {
            val began = System.nanoTime()
            val started = withContext(Dispatchers.IO) { runCatching { launch(port, key) }.onFailure { Log.e("Tasker", "server", it) }.getOrNull() }
            process = started
            try {
                if (started != null) Log.w("Tasker", "server ended: " + runInterruptible(Dispatchers.IO) { started.waitFor() })
            } finally {
                started?.destroy()
            }
            wait = if (System.nanoTime() - began > 30_000_000_000) 500 else (wait * 2).coerceAtMost(30_000)
            delay(wait)
        }
    }

    /** `--preserve-symlinks`: by its real name, `libbetter_sqlite3.so`, Node would read the addon as a script. */
    private fun launch(port: Int, key: String): Process = ProcessBuilder(File(native, "libnode.so").path, "--use-bundled-ca", "--preserve-symlinks", "start.mjs").run {
        directory(File(root, "app"))
        redirectErrorStream(true)
        redirectOutput(File(root, "log.txt"))
        environment() += mapOf(
            "LD_LIBRARY_PATH" to native.path, "HOME" to root.path, "TMPDIR" to context.cacheDir.path, "TZ" to TimeZone.getDefault().id,
            "NODE_ENV" to "production", "HOST" to HOST, "PORT" to port.toString(), "DATABASE_PATH" to File(root, "data/tasker.db").path,
            // Plain http, but it never leaves the device.
            "TASKER_LOCAL_KEY" to key, "TASKER_INSECURE_COOKIE" to "1",
        )
        start()
    }

    /** The program anew after each update of the app; the data beside it stays. */
    private fun unpack() {
        val app = File(root, "app")
        val stamp = File(root, "unpacked")
        val version = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime.toString()
        if (!stamp.exists() || stamp.readText() != version) {
            app.deleteRecursively()
            ZipInputStream(context.assets.open("server.zip").buffered()).use { zip ->
                generateSequence { zip.nextEntry }.forEach { e ->
                    val file = File(app, e.name)
                    if (e.isDirectory) file.mkdirs() else { file.parentFile?.mkdirs(); file.outputStream().use(zip::copyTo) }
                }
            }
            File(root, "data").mkdirs()
            stamp.writeText(version)
        }
        // Where better-sqlite3 looks. The folder of the libraries moves with every update.
        val link = File(app, "node_modules/better-sqlite3/build/Release/better_sqlite3.node")
        link.parentFile?.mkdirs()
        link.delete()
        Os.symlink(File(native, "libbetter_sqlite3.so").path, link.path)
    }

    /** The same one each time, as the copy on the device and the session are kept by address. */
    private fun port(): Int {
        val file = File(root, "port")
        fun free(port: Int) = runCatching { ServerSocket(port, 1, InetAddress.getByName(HOST)).use { it.localPort } }.getOrNull()
        val port = runCatching { file.readText().toInt() }.getOrNull()?.let(::free) ?: free(0) ?: error("no port")
        file.writeText(port.toString())
        return port
    }
}
