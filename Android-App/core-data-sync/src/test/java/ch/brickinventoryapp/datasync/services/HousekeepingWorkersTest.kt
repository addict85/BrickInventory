package ch.brickinventoryapp.datasync.services

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.work.ListenableWorker
import androidx.work.WorkerFactory
import androidx.work.WorkerParameters
import androidx.work.testing.TestListenableWorkerBuilder
import ch.brickinventoryapp.data.testing.testPartListVault
import ch.brickinventoryapp.data.util.PART_LIST_DEADLINE_MS
import ch.brickinventoryapp.dataapi.alert.PriceAlertRepository
import ch.brickinventoryapp.datasync.services.alert.PriceAlertWorker
import ch.brickinventoryapp.datasync.services.service.PartListsCleaner
import ch.brickinventoryapp.resources.R
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The two small workers: the cleaner deletes an expired parts list together with its notification and leaves a
 * fresh one; the price alert asks again only when the server was unreachable.
 *
 * Counter-checks (seen red):
 *   A                      PartListsCleaner without cancel(DONE_ID) → red „the notification goes …“
 *   alarm-retry-lost       PriceAlertWorker returns success() also for an unreachable server → red „unreachable asks again“
 *   alarm-locked-leaks     message() without setPublicVersion → red „locked only the hint“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class HousekeepingWorkersTest {

    private val harness = WorkerHarness()
    private val ctx = harness.ctx
    private val vault = testPartListVault()

    private fun cleaner() = TestListenableWorkerBuilder<PartListsCleaner>(ctx).build()

    private fun postDone() = ctx.getSystemService(NotificationManager::class.java).notify(
        DONE_ID,
        NotificationCompat.Builder(ctx, "pdf_export_channel").setSmallIcon(R.drawable.ic_stat_brick).build(),
    )

    @Test
    fun `an expired parts list goes with its notification, a fresh one stays`() {
        val fresh = vault.put(ctx.filesDir, null, ByteArray(200))
        postDone()
        assertEquals(ListenableWorker.Result.success(), cleaner().doWork())
        assertNotNull("a fresh list stays", vault.read(ctx.filesDir))
        assertNotNull("and so does its notification", harness.notification(DONE_ID))

        fresh.setLastModified(System.currentTimeMillis() - PART_LIST_DEADLINE_MS - 1_000)
        assertEquals(ListenableWorker.Result.success(), cleaner().doWork())
        assertNull("the expired list is deleted", vault.read(ctx.filesDir))
        assertNull("the notification goes with it", harness.notification(DONE_ID))
    }

    private fun alertWorker(reachable: Boolean) = TestListenableWorkerBuilder<PriceAlertWorker>(ctx)
        .setWorkerFactory(object : WorkerFactory() {
            override fun createWorker(appContext: Context, workerClassName: String, workerParameters: WorkerParameters) =
                PriceAlertWorker(
                    appContext,
                    workerParameters,
                    object : PriceAlertRepository {
                        override suspend fun pass() = reachable
                    },
                )
        })
        .build()

    @Test
    fun `the price alert asks again only when the server was unreachable`() = runBlocking {
        assertEquals(ListenableWorker.Result.success(), alertWorker(reachable = true).doWork())
        assertEquals("unreachable asks again", ListenableWorker.Result.retry(), alertWorker(reachable = false).doWork())
    }

    @Test
    fun `a price alert shows set and price only unlocked`() {
        val n = PriceAlertWorker.message(ctx, "10294 Titanic unter 600.–", null)
        assertEquals("10294 Titanic unter 600.–", harness.text(n))
        assertEquals(NotificationCompat.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("locked only the hint", ctx.getString(R.string.alert_locked), harness.text(n.publicVersion))
    }

    private companion object {
        const val DONE_ID = 44
    }
}
