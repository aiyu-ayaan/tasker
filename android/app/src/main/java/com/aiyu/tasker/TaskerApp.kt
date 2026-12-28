package com.aiyu.tasker

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import androidx.core.content.getSystemService
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.lifecycle.lifecycleScope
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import com.aiyu.tasker.engine.store.Tasker
import dagger.hilt.android.HiltAndroidApp
import javax.inject.Inject
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

@HiltAndroidApp
class TaskerApp : Application(), SingletonImageLoader.Factory {
    @Inject lateinit var tasker: Tasker

    override fun onCreate() {
        super.onCreate()
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) = tasker.hurry()
            override fun onStop(owner: LifecycleOwner) = tasker.flushCanvases()
        })
        ProcessLifecycleOwner.get().lifecycleScope.launch {
            tasker.state.map { it.dueWanted }.filterNotNull().distinctUntilChanged().collect { scheduleGithubDue(this@TaskerApp, it) }
        }
        getSystemService<ConnectivityManager>()?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { mainExecutor().execute(tasker::hurry) }
        })
    }

    private fun mainExecutor() = androidx.core.content.ContextCompat.getMainExecutor(this)

    /** Pictures are private: they need the session. */
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context).components { add(OkHttpNetworkFetcherFactory(callFactory = { tasker.client })) }.build()
}
