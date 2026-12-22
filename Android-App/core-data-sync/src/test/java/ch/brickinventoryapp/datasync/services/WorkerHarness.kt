package ch.brickinventoryapp.datasync.services

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.ListenableWorker
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.WorkerFactory
import androidx.work.WorkerParameters
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockWebServer
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.TimeUnit

/** What the worker tests share: the test WorkManager, the redirect to the test server, the posted notifications. */
internal class WorkerHarness(create: (Context, String, WorkerParameters) -> ListenableWorker? = { _, _, _ -> null }) {
    val ctx: Context = ApplicationProvider.getApplicationContext()

    val factory = object : WorkerFactory() {
        override fun createWorker(appContext: Context, workerClassName: String, workerParameters: WorkerParameters) =
            create(appContext, workerClassName, workerParameters)
    }

    init {
        WorkManagerTestInitHelper.initializeTestWorkManager(
            ctx,
            Configuration.Builder().setExecutor(SynchronousExecutor()).setWorkerFactory(factory).build(),
        )
    }

    /** The unique work [name], or null if none was enqueued. */
    fun work(name: String): WorkInfo? = WorkManager.getInstance(ctx).getWorkInfosForUniqueWork(name).get().lastOrNull()

    /** Lets the network constraint pass and waits until the coroutine worker has ended. */
    fun runToEnd(name: String): WorkInfo {
        val id = checkNotNull(work(name)) { "$name not enqueued" }.id
        WorkManagerTestInitHelper.getTestDriver(ctx)!!.setAllConstraintsMet(id)
        return runBlocking {
            withTimeout(20_000) { WorkManager.getInstance(ctx).getWorkInfoByIdFlow(id).filterNotNull().first { it.state.isFinished } }
        }
    }

    fun notification(id: Int): Notification? =
        shadowOf(ctx.getSystemService(NotificationManager::class.java)).getNotification(id)

    fun text(n: Notification?): String? = n?.extras?.getCharSequence(NotificationCompat.EXTRA_TEXT)?.toString()
}

/** The streams ask the placeholder address, as in the app where the guard sets the server; here it is [server]. */
internal fun redirectingClient(server: MockWebServer): OkHttpClient = OkHttpClient.Builder()
    .addInterceptor { chain ->
        val target = server.url("/")
        val url = chain.request().url.newBuilder().scheme(target.scheme).host(target.host).port(target.port).build()
        chain.proceed(chain.request().newBuilder().url(url).build())
    }
    .readTimeout(5, TimeUnit.SECONDS)
    .build()
