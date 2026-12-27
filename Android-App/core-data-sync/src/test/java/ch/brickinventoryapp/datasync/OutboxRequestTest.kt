package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testMissingPartsRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.datacollection.testing.testWantedRepository
import ch.brickinventoryapp.dataremote.testing.BrickApiService
import ch.brickinventoryapp.dataremote.testing.completingConverter
import ch.brickinventoryapp.dataremote.testing.testSession
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import okhttp3.OkHttpClient
import okhttp3.Request
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import retrofit2.Retrofit
import java.io.IOException
import java.time.LocalDate

/**
 * One kind of edit after the other: the request the repository makes online, through the interface generated from the
 * contract, against what the outbox makes of the same edit later, alone and in the batch. The server fingerprints a
 * request by method, address and body, so any difference turns the repetition of an edit whose first answer was lost
 * into a refusal. The edit is taken from the outbox as the repository left it there, not built by the test.
 *
 * Counter-checks (patches under test-counterchecks/, E not measured):
 *   A  batchItem() for DeletePart with the query "owner_user_id" → red “… DeletePart” (address)
 *   B  batchItem() for EditFigure without If-Match → red “… EditFigure”
 *   C  batchItem() for RecordSet as PUT → red “… RecordSet”
 *   D  ServerSender.request() without If-Match on PUT → red “… EditPart” and “… EditFigure” (alone only)
 *   E  a kind missing from CASES → red “every kind of edit is compared”
 */
@RunWith(Parameterized::class)
class OutboxRequestTest(private val kind: String, private val make: suspend Repositories.() -> Unit) {

    /** What the server tells requests apart by, and the headers that go with it. */
    private data class Sent(val method: String, val path: String, val body: JsonElement?, val ifMatch: String?, val key: String?)

    private val sent = mutableListOf<Sent>()

    /** Keeps the request and loses the connection: the edit stays in the outbox. */
    private val api = Retrofit.Builder().baseUrl("http://localhost:3000/")
        .client(
            OkHttpClient.Builder().addInterceptor { chain ->
                sent += chain.request().seen()
                throw IOException("no connection")
            }.build()
        )
        .addConverterFactory(completingConverter())
        .build().create(BrickApiService::class.java)

    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "a" })

    /** The app's repositories, as a screen calls them. */
    class Repositories(api: BrickApiService, store: OfflineStore) {
        val sets = testSetsRepository(api, store)
        val missing = testMissingPartsRepository(api, store)
        val wanted = testWantedRepository(api, store)
        val parts = testPartsRepository(api, store)
        val figures = testMinifigsRepository(api, store)
    }

    private fun Request.seen() = Sent(
        method,
        url.encodedPath + url.encodedQuery?.let { "?$it" }.orEmpty(),
        body?.let { b -> Buffer().also(b::writeTo).readUtf8().ifBlank { null }?.let(BrickJson::parseToJsonElement) },
        header("If-Match"),
        header("Idempotency-Key"),
    )

    @Test
    fun `the outbox sends the request the screen made`() = runBlocking {
        val part = ManualPartView(partNumber = "3001 pr", colorId = 5, quantity = 3, userId = 7, version = "p1")
        val figure = ManualMinifigView(figNumber = "sw0001/a", quantity = 3, userId = 7, version = "f1")
        store.adopt(Slots.MANUAL_PARTS, listOf(part))
        store.adopt(Slots.MANUAL_FIGURES, listOf(figure))
        Repositories(api, store).make()
        val online = sent.single()
        val waiting = outbox.all("a").single()
        assertEquals(kind, waiting.editing::class.java.simpleName)
        assertEquals(waiting.key, online.key)

        val item = waiting.editing.batchItem(waiting.key, BrickJson)
        assertEquals("in the batch", online, Sent(item.method, item.path, item.body, item.ifMatch, item.key))

        sent.clear()
        ServerSender(api, api, store, BrickJson, testSession).send(waiting.editing, waiting.key)
        assertEquals("alone", online, sent.single())
    }

    @Test
    fun `every kind of edit is compared`() {
        val kinds = Editing::class.java.declaredClasses.filter { Editing::class.java.isAssignableFrom(it) }.map { it.simpleName }
        assertEquals(kinds.sorted(), CASES.map { it.first }.sorted())
    }

    companion object {
        private val PRICE = Money(19_9900)

        private val CASES: List<Pair<String, suspend Repositories.() -> Unit>> = listOf(
            "SetQuantity" to { sets.changeQuantityBy("10305-1", -2) },
            "SetMissing" to { missing.save("10305-1", MissingParts(mapOf(PartialKey("3001", 4) to 2), mapOf("sw0001" to 1))) },
            "RecordSet" to {
                sets.addSet(
                    EntryRequest("10305-1", 2, PRICE, Condition.NEW, 7, "Keller", CurrencyCode("EUR"), LocalDate.of(2026, 11, 30))
                )
            },
            "CreateWantedItem" to { wanted.createWantedItem("21330-1", Condition.USED, 7) },
            "DeleteWantedItem" to { wanted.deleteWantedItem("21330-1", Condition.USED, 7) },
            "RecordPart" to { parts.addPart("3001", 5, "Red", "C91A09", 3, PRICE, Condition.NEW, 7, "Box") },
            "EditPart" to { parts.updatePart("3001 pr", 5, quantity = 4, unitPrice = PRICE, owner = 7) },
            "DeletePart" to { parts.deletePart("3001 pr", 5, owner = 7) },
            "RecordFigure" to { figures.addMinifig("sw0001", "sw0001a", 2, PRICE, Condition.USED, 7, "Box") },
            "EditFigure" to { figures.updateMinifig("sw0001/a", quantity = 4, unitPrice = PRICE, owner = 7) },
            "DeleteFigure" to { figures.deleteMinifig("sw0001/a", owner = 7) },
        )

        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun cases(): List<Array<Any>> = CASES.map { (kind, make) -> arrayOf(kind, make) }
    }
}
