package ch.brickinventoryapp.data

import android.Manifest
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import androidx.core.app.NotificationCompat
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.session.AccountDataStep
import ch.brickinventoryapp.data.session.AccountFilesStep
import ch.brickinventoryapp.data.session.BackgroundWorkStep
import ch.brickinventoryapp.data.session.CleanupOrder
import ch.brickinventoryapp.data.session.CleanupStep
import ch.brickinventoryapp.data.session.CrashReportsStep
import ch.brickinventoryapp.data.session.DevicesCleanup
import ch.brickinventoryapp.data.session.GuestSharesStep
import ch.brickinventoryapp.data.session.ImageCachesStep
import ch.brickinventoryapp.data.session.NotificationsStep
import ch.brickinventoryapp.data.session.OpenCleanup
import ch.brickinventoryapp.data.session.PasswordRequiredState
import ch.brickinventoryapp.data.session.RequestKeyStep
import ch.brickinventoryapp.data.session.SecondFactorState
import ch.brickinventoryapp.data.session.SessionEndStep
import ch.brickinventoryapp.data.session.SessionWork
import ch.brickinventoryapp.data.session.StoreKeyStep
import ch.brickinventoryapp.data.session.TokenKeyStep
import ch.brickinventoryapp.data.util.PDF_CONFIDENTIAL_FOLDER
import ch.brickinventoryapp.data.util.PartListGrants
import ch.brickinventoryapp.dataapi.session.GuestShareCleanup
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataremote.account.AccountDataDeletion
import ch.brickinventoryapp.dataremote.account.BindingReset
import ch.brickinventoryapp.dataremote.device.AlertPrefs
import ch.brickinventoryapp.dataremote.device.SessionEnd
import ch.brickinventoryapp.dataremote.testing.TestDevice
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.dataremote.testing.sessionEnd
import ch.brickinventoryapp.dataremote.testing.store
import ch.brickinventoryapp.dataremote.testing.testTokenParts
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.dataremote.testing.usernameKeys
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import coil3.ImageLoader
import coil3.disk.DiskCache
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.Cache
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Path.Companion.toOkioPath
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

/**
 * After signing out nothing of the account remains on the device: the real DevicesCleanup
 * with real stores, each filled before, empty afterwards — and what lay encrypted with
 * the old store key is no longer readable. Here in core-data, because the cleanup is
 * module-internal; the order around it (server, widget, session) is LogoutOrderTest in core-state.
 *
 * Counter-checks (Robolectric, each measured red once):
 *   logout-leaves-preview     preview.clearAll() removed → red "… preview"
 *   logout-leaves-part-list   cleanUpAccountFiles removed → red „… Teileliste“
 *   logout-leaves-messages    cancelAll() removed → red „… Preisalarm-Meldung“
 *   A  StoreKeyStep renewing whatever still waits → red "a waiting sign-out job keeps …" (the key is new)
 *   logout-without-new-key  store.renew() removed → red "… old key"
 *   logout-keeps-token-key  tokenVault.forgetNow() removed → red "the token key is deleted"
 *   logout-ignores-job      pending() check removed → red "the job still needs the token key"
 *   logout-keeps-crashes    crashes.delete() removed → red "Crash reports"
 *   logout-keeps-request-key  requestBinding.forget() removed → red "the request key is deleted" and
 *                             "the request key goes even then"
 * Counter-check (run here): cleanUpConfidentialPdfs removed from cleanUp() → red "… Voucher PDF".
 * Counter-checks (each alone, seen red):
 *   DevicesCleanup runs the set as given instead of sorted → red "the keys go last, in their order"
 *   STORE_KEY after TOKEN_KEY in CleanupOrder → red there ("store key new" missing)
 *   the init check removed → red "a step missing from the graph …"
 *   C  cleanUp() without open.begin() → red "a cleanup cut off …" (nothing runs at the next start)
 * Counter-checks (not measured):
 *   GuestSharesStep removing whatever the choice → red "received shares stay unless asked" (after sign-out …)
 *   GuestSharesStep ignoring REMOVE → red "asked, the received shares go"
 *   B  BACKGROUND_WORK after FILES in CleanupOrder → red "PartList" (the stopped export's file stays)
 *   GUEST_SHARES after ACCOUNT_DATA in CleanupOrder → red "received shares go right after the session"
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class LogoutCleansEverythingTest {

    private val ctx = ApplicationProvider.getApplicationContext<Application>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Key, pending binding and its job; counted here is whether the cleanup ends them (RequestKeyBindingTest). */
    private val requestBinding = object : BindingReset {
        var forgotten = 0
        var atForget: () -> Unit = {}
        override fun forget() {
            atForget()
            forgotten++
        }
    }
    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = when (request.path) {
                "/bild.png" -> MockResponse().setHeader("Cache-Control", "max-age=600").setBody("bild")
                else -> MockResponse().setBody("""{"success":true}""")
            }
        }
        start()
    }

    /** Robolectric has no AndroidKeyStore; wrapping here is only for show. Counts deleted keys. */
    private class PlainVault : TokenEncryption {
        var forgotten = 0
        var atForget: () -> Unit = {}
        override fun encrypt(plaintext: String) = plaintext
        override fun decrypt(saved: String) = saved
        override fun forgetNow() {
            atForget()
            forgotten++
        }
    }
    private val tokenVault = PlainVault()

    /** Counts the removals of received shares, and what the session looked like at that moment. */
    private val guestShares = object : GuestShareCleanup {
        var removed = 0
        var atRemove: suspend () -> Unit = {}
        override suspend fun removeAll() {
            atRemove()
            removed++
        }
    }

    /** An export that is done just then puts its parts list on the disk, as the real one could until it is stopped. */
    private val sessionWork = SessionWork {
        stoppedWork++
        atStop()
    }
    private var stoppedWork = 0
    private var atStop: suspend () -> Unit = {}

    /** One kept report, as CrashRecorder keeps them in the app. */
    private class KeptCrash : CrashReports {
        var text: String? = "java.lang.IllegalStateException\n\tat ch.brickinventoryapp.app.MainActivity.onCreate"
        override fun latest(): String? = text
        override fun delete() { text = null }
    }

    /** The real steps, handed over backwards: DevicesCleanup has to put them in order itself. */
    @Suppress("LongParameterList") // One argument per store the test filled; each step gets its own.
    private fun cleanup(
        prefs: SessionEnd,
        offline: OfflineStore,
        imageClient: OkHttpClient,
        preview: PreviewMemory,
        loader: ImageLoader,
        crashes: CrashReports,
        storeKey: StoreKey,
        pending: Boolean,
    ) = DevicesCleanup(
        linkedSetOf(
            RequestKeyStep(requestBinding), TokenKeyStep(tokenVault) { pending }, StoreKeyStep(storeKey, offline, Dispatchers.IO),
            NotificationsStep(
                ctx
            ),
            CrashReportsStep(crashes, Dispatchers.IO), ImageCachesStep(imageClient, preview, loader, Dispatchers.IO),
            AccountFilesStep(
                ctx,
                PartListGrants { },
                Dispatchers.IO
            ),
            AccountDataStep(AccountDataDeletion(offline)), GuestSharesStep(guestShares), BackgroundWorkStep(sessionWork),
            SessionEndStep(prefs, PasswordRequiredState(), SecondFactorState()),
        ),
        OpenCleanup(ctx, Dispatchers.IO),
    )

    @After
    fun tearDown() {
        scope.cancel()
        runCatching { server.shutdown() }
    }

    private fun file(basis: File, path: String) = File(basis, path).apply {
        parentFile?.mkdirs()
        writeText("inhalt")
    }

    /** Parts list, instruction and a price alert notification. */
    private fun createFilesAndMessage(): Pair<File, File> {
        val files = Pair(file(ctx.filesDir, "pdf/teileliste.bin"), file(ctx.cacheDir, "anleitung_x.bin"))
        shadowOf(ctx).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("preisalarm", "Preisalarm", NotificationManager.IMPORTANCE_DEFAULT))
        nm.notify(
            1,
            NotificationCompat.Builder(ctx, "preisalarm").setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("10294-1 unter 500 CHF").build()
        )
        return files
    }

    @Test
    fun `after sign-out every store is empty and the old key worthless`() = runBlocking {
        val address = server.url("/").toString().trimEnd('/')
        val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "abmelden-${System.nanoTime()}.preferences_pb") }
        val device = TestDevice(ctx, store, testTrustCipher())
        val parts = testTokenParts(store, tokenVault, device, scope)
        val prefs = parts.store().also { it.waitOnStart() }
        prefs.saveServerUrl(address)
        prefs.saveAuthToken("token-brickfan")
        prefs.saveUsername("brickfan")
        device.alert.setAlertMark("2026-11-05T10:00:00Z")

        val storeKey = StoreKey(File(ctx.noBackupFilesDir, "test.key"), PlainVault())
        val secret = StoreCipher { storeKey.forTarget("x") }.encrypt("Sammlung von brickfan".toByteArray(), "x/1")
        val offline = TestStore()
        offline.adopt(Slots.SETS, listOf(testSetItem(setNumber = "10294-1")).map { it.asView() })
        offline.adopt(
            Slots.METRICS,
            listOf(MetricsView(totalSets = 1, totalQuantity = 1, totalInstructions = 0, totalParts = 0, totalMinifigs = 0))
        )
        offline.queue.buffer(Editing.DeleteWantedItem("10294-1", Condition.NEW, 1))
        val preview = PreviewMemory({
            File(ctx.filesDir, "vorschau")
        }, StoreCipher { storeKey.forTarget("vorschau") }) { storeKey.forTarget("namen") }
        preview.write("$address/images/sets/10294-1_thumb.jpg", "vorschaubild".toByteArray())
        val imageClient = OkHttpClient.Builder().cache(Cache(File(ctx.cacheDir, "bild-http"), 1_000_000)).build()
        imageClient.newCall(Request.Builder().url("$address/bild.png").build()).execute().close()
        val loader = ImageLoader.Builder(ctx)
            .diskCache { DiskCache.Builder().directory(File(ctx.cacheDir, "coil").toOkioPath()).build() }.build()
        val coil = checkNotNull(loader.diskCache)
        coil.openEditor("bild")!!.apply {
            coil.fileSystem.write(data) { writeUtf8("bild") }
            coil.fileSystem.write(metadata) { writeUtf8("m") }
        }.commit()
        val (partList, instruction) = createFilesAndMessage()
        val voucher = file(ctx.cacheDir, "$PDF_CONFIDENTIAL_FOLDER/pdfview_alt.pdf")
        val messages = shadowOf(ctx.getSystemService(NotificationManager::class.java))
        assertEquals("Precondition: a notification is there", 1, messages.allNotifications.size)
        assertTrue("Precondition: image cache filled", imageClient.cache!!.urls().hasNext())
        assertTrue("Precondition: preview stored", File(ctx.filesDir, "vorschau").walkTopDown().any { it.isFile })
        val oldKey = storeKey.fetch().copyOf()
        val crashes = KeptCrash()

        val seenAtTokenKey = mutableListOf<String>()
        tokenVault.atForget = {
            if (prefs.authTokenState.value.isNullOrEmpty()) seenAtTokenKey += "token gone"
            if (!storeKey.fetch().contentEquals(oldKey)) seenAtTokenKey += "store key new"
            if (requestBinding.forgotten == 0) seenAtTokenKey += "request key still there"
        }
        requestBinding.atForget = { if (tokenVault.forgotten == 1) seenAtTokenKey += "token key gone before the request key" }
        atStop = {
            assertEquals("the session ends before its work, or the work would start anew", "", prefs.tokenNow())
            file(ctx.filesDir, "pdf/teileliste.bin")
        }
        // The person gave the waiting edit up in sign-out's question (state.ui.Logout).
        offline.held.giveUpAll()
        cleanup(parts.sessionEnd, offline, imageClient, preview, loader, crashes, storeKey, pending = false)
            .cleanUp(GuestShares.KEEP)
        assertEquals("background work is stopped", 1, stoppedWork)

        assertEquals(
            "the keys go last, in their order",
            listOf("token gone", "store key new", "request key still there", "token key gone before the request key"),
            seenAtTokenKey,
        )

        val stored = store.data.first()
        assertEquals("Token", "", prefs.tokenNow())
        assertFalse(
            "Username",
            usernameKeys.any { it in stored.asMap() }
        )
        assertFalse("Price alert mark", AlertPrefs.ALERT_MARK in stored.asMap())
        assertNull("Metrics", offline.read(Slots.METRICS)?.list?.takeIf { it.isNotEmpty() })
        assertNull("Stock", offline.read(Slots.SETS)?.list?.takeIf { it.isNotEmpty() })
        assertFalse("Outbox", offline.queue.waiting())
        // Looked at on disk: the names hang on the store key, and that is a different one afterwards.
        assertTrue("Preview", File(ctx.filesDir, "vorschau").walkTopDown().none { it.isFile })
        assertFalse("HTTP-Bildcache", imageClient.cache!!.urls().hasNext())
        assertNull("Coil-Bildcache", coil.openSnapshot("bild"))
        assertFalse("PartList", partList.exists())
        assertFalse("Instruction", instruction.exists())
        assertFalse("Voucher PDF", voucher.exists())
        assertEquals("Price alert notification", 0, messages.allNotifications.size)
        assertNull("Crash reports", crashes.latest())
        assertNotEquals("The store key is still the old one", oldKey.toList(), storeKey.fetch().toList())
        assertNull(
            "Remains encrypted with the old key are readable",
            StoreCipher { storeKey.forTarget("x") }.decrypt(secret, "x/1")
        )
        assertEquals("the token key is deleted", 1, tokenVault.forgotten)
        assertEquals("the request key is deleted", 1, requestBinding.forgotten)
        assertEquals("received shares stay unless asked", 0, guestShares.removed)
    }

    @Test
    fun `received shares go when asked, right after the session ends`() = runBlocking {
        val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "gast-${System.nanoTime()}.preferences_pb") }
        val device = TestDevice(ctx, store, testTrustCipher())
        val parts = testTokenParts(store, tokenVault, device, scope)
        val prefs = parts.store().also { it.waitOnStart() }
        prefs.saveAuthToken("token-brickfan")
        val offline = TestStore()
        offline.adopt(Slots.SETS, listOf(testSetItem(setNumber = "10179-1")).map { it.asView() })
        val seen = mutableListOf<String>()
        guestShares.atRemove = {
            if (prefs.tokenNow().isEmpty()) seen += "session ended"
            if (offline.read(Slots.SETS)?.list.isNullOrEmpty()) seen += "account data already gone"
        }
        val storeKey = StoreKey(File(ctx.noBackupFilesDir, "gast.key"), PlainVault())
        val preview =
            PreviewMemory({ File(ctx.filesDir, "vorschau3") }, StoreCipher { storeKey.forTarget("v") }) { storeKey.forTarget("n") }
        cleanup(
            parts.sessionEnd,
            offline,
            OkHttpClient(),
            preview,
            ImageLoader.Builder(ctx).build(),
            CrashReports.None,
            storeKey,
            pending = false,
        ).cleanUp(GuestShares.REMOVE)
        assertEquals("asked, the received shares go", 1, guestShares.removed)
        assertEquals("received shares go right after the session", listOf("session ended"), seen)
    }

    @Test
    fun `a waiting sign-out job keeps the token key, a waiting edit the store key`() = runBlocking {
        val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "warten-${System.nanoTime()}.preferences_pb") }
        val device = TestDevice(ctx, store, testTrustCipher())
        val parts = testTokenParts(store, tokenVault, device, scope)
        val prefs = parts.store().also { it.waitOnStart() }
        val storeKey = StoreKey(File(ctx.noBackupFilesDir, "warten.key"), PlainVault())
        val oldKey = storeKey.fetch().copyOf()
        // The session ran out with an edit still waiting: it can only be read with the key it was stored under.
        val offline = TestStore()
        offline.queue.buffer(Editing.DeleteWantedItem("10294-1", Condition.NEW, 1))
        val preview =
            PreviewMemory({ File(ctx.filesDir, "vorschau2") }, StoreCipher { storeKey.forTarget("v") }) { storeKey.forTarget("n") }
        cleanup(
            parts.sessionEnd,
            offline,
            OkHttpClient(),
            preview,
            ImageLoader.Builder(ctx).build(),
            CrashReports.None,
            storeKey,
            pending = true,
        ).cleanUp(GuestShares.KEEP)
        assertEquals("the waiting edit stays readable", oldKey.toList(), storeKey.fetch().toList())
        assertTrue("the waiting edit stays", offline.held.anyLeft())
        assertEquals("the job still needs the token key", 0, tokenVault.forgotten)
        assertEquals("the request key goes even then", 1, requestBinding.forgotten)
    }

    /** The token is gone with the first step, so nothing else would remind the app of what is left. */
    @Test
    fun `a cleanup cut off after the session is finished at the next start, and only once`() = runBlocking {
        val ran = mutableListOf<String>()
        var dies = true
        val steps = CleanupOrder.entries.mapTo(mutableSetOf<CleanupStep>()) { place ->
            object : CleanupStep {
                override val order = place
                override suspend fun run(guestShares: GuestShares) {
                    if (dies && order == CleanupOrder.ACCOUNT_DATA) error("dead")
                    ran += "$order:$guestShares"
                }
            }
        }
        fun started() = DevicesCleanup(steps, OpenCleanup(ctx, Dispatchers.IO))
        started().finishOpen()
        assertEquals("nothing is open", emptyList<String>(), ran)

        assertTrue("the process dies on the way", runCatching { started().cleanUp(GuestShares.REMOVE) }.isFailure)
        ran.clear()
        dies = false
        started().finishOpen()
        assertEquals((CleanupOrder.entries - CleanupOrder.SESSION).map { "$it:REMOVE" }, ran)

        ran.clear()
        started().finishOpen()
        assertEquals("the next account's data stays", emptyList<String>(), ran)
    }

    @Test
    fun `a step missing from the graph refuses the cleanup instead of leaving its data`() {
        val steps = setOf(RequestKeyStep(requestBinding), NotificationsStep(ctx))
        val missing = runCatching { DevicesCleanup(steps, OpenCleanup(ctx, Dispatchers.IO)) }.exceptionOrNull()
        assertTrue("a cleanup without most steps was built: $missing", missing is IllegalArgumentException)
    }
}
