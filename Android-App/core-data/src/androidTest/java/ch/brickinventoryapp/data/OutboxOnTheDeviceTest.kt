package ch.brickinventoryapp.data

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import ch.brickinventoryapp.contract.PartEditConflict
import ch.brickinventoryapp.contract.testing.testPartValuationItem
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.ReconcileOutcome
import ch.brickinventoryapp.data.local.ServerSender
import ch.brickinventoryapp.data.testing.TestApi
import ch.brickinventoryapp.data.testing.testPartsRepository
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.EncryptedRoom
import ch.brickinventoryapp.offline.testing.testOfflineStore
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.ServerSocket
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * An edit made offline on a real Android, end to end: captured into the encrypted stock (SQLCipher) while
 * nothing answers, sent once the server is there, and on a 409 edit_conflict held with the server's state;
 * the held edit survives closing and reopening the encrypted file. OutboxConflictTest checks the same
 * decisions under Robolectric, on the host's plain SQLite and without a real socket.
 *
 * Counter-checks (no emulator here; CI job device-tests on the managed device pixel6Api34):
 *   in Fetch.write the transient branch without queue.buffer → red “offline, the edit waits in the stock”
 *   the `is SendOutcome.Conflict` branch holds nothing → red “the conflict is held with the server's state”
 *   EncryptedRoom with a fresh store key on reopening → red “the held edit survives reopening”
 */
@RunWith(AndroidJUnit4::class)
class OutboxOnTheDeviceTest {

    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val keyFile = File(context.noBackupFilesDir, "test-${UUID.randomUUID()}.schluessel")
    private val name = "test-${UUID.randomUUID()}.db"

    /** The Keystore wrapping is core-security's own device test; here only stock and outbox are under test. */
    private object Unwrapped : TokenEncryption {
        override fun encrypt(plaintext: String) = plaintext
        override fun decrypt(saved: String) = saved
    }

    /** A port nobody listens on yet: until the server starts there, the device is as good as offline. */
    private val port = ServerSocket(0).use { it.localPort }
    private val server = MockWebServer()
    private val api = TestApi.forTarget(
        "http://127.0.0.1:$port/",
        OkHttpClient.Builder().connectTimeout(2, TimeUnit.SECONDS).readTimeout(2, TimeUnit.SECONDS).build(),
    )

    private fun storeKey() = StoreKey(keyFile, Unwrapped)

    @After
    fun tearDown() {
        runCatching { server.shutdown() }
        context.deleteDatabase(name)
        keyFile.delete()
    }

    @Test
    fun anOfflineEditIsSentOnceTheServerIsThereAndAConflictIsHeldAcrossReopening() = runBlocking {
        StoreKey(keyFile, Unwrapped).fetch().fill(0)
        EncryptedRoom(context, storeKey(), name).use { room ->
            val store = testOfflineStore(room.stock, room.outbox, { "a" })
            store.adopt(
                Slots.MANUAL_PARTS,
                listOf(ManualPartView(partNumber = "3001", colorId = 5, quantity = 3, unitPrice = Money.from(1.5), condition = Condition.NEW, version = "7")),
            )

            val r = testPartsRepository(api, store).updatePart("3001", 5, 4, Money.from(2.0), Condition.NEW, null)
            assertTrue("offline, the edit is accepted", r is Outcome.Success)
            assertEquals("offline, the edit waits in the stock", 1, room.outbox.count("a").first())

            server.start(port)
            val now = testPartValuationItem(partNumber = "3001", colorId = 5, quantity = 3, unitPrice = 5.0, condition = Condition.NEW, version = "12")
            server.enqueue(
                TestApi.response(
                    BrickJson.encodeToString(
                        PartEditConflict.serializer(),
                        PartEditConflict(success = false, error = "anderswo geändert", code = "edit_conflict", current = now),
                    ),
                    409,
                ),
            )
            val sync = Reconcile(store, room.outbox, ServerSender(api, api, api, store, BrickJson))
            assertEquals(ReconcileOutcome.DONE, sync.send())
            val sent = server.takeRequest(2, TimeUnit.SECONDS)
            assertEquals("the edit names the version it was made on", "\"7\"", sent?.getHeader("If-Match"))
            assertEquals("nothing waits any more", 0, room.outbox.count("a").first())
            val held = sync.held().first().single()
            assertTrue("the conflict is held with the server's state", held.conflict)
            assertEquals(EntryValues(quantity = 3, unitPrice = Money.from(5.0), condition = Condition.NEW, version = "12"), held.server)
        }

        EncryptedRoom(context, storeKey(), name).use { room ->
            val store = testOfflineStore(room.stock, room.outbox, { "a" })
            val held = Reconcile(store, room.outbox, ServerSender(api, api, api, store, BrickJson)).held().first()
            assertEquals("the held edit survives reopening", 1, held.size)
            assertEquals(EntryValues(quantity = 4, unitPrice = Money.from(2.0), condition = Condition.NEW), held.single().mine)
        }
    }
}
