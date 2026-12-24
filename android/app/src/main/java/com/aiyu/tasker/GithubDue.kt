package com.aiyu.tasker

import android.content.Context
import androidx.work.*
import java.util.concurrent.TimeUnit

/**
 * Nudges the server from time to time to send the copies on GitHub that are due. When and how often anything goes there
 * is the server's business, so this only ever asks for what is due, never for one project to be sent.
 */
class GithubDue(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = if ((applicationContext as TaskerApp).tasker.githubDue()) Result.success() else Result.retry()
}

fun scheduleGithubDue(context: Context, wanted: Boolean) {
    val work = WorkManager.getInstance(context)
    if (!wanted) {
        work.cancelUniqueWork("github-due")
        return
    }
    work.enqueueUniquePeriodicWork(
        "github-due", ExistingPeriodicWorkPolicy.KEEP,
        PeriodicWorkRequestBuilder<GithubDue>(30, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.MINUTES)
            .build(),
    )
}
