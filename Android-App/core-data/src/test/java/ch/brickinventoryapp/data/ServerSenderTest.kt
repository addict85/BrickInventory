package ch.brickinventoryapp.data

import ch.brickinventoryapp.contract.AddMinifigRequest
import ch.brickinventoryapp.contract.AddPartRequest
import ch.brickinventoryapp.contract.AddSetRequest
import ch.brickinventoryapp.contract.UpdateManualItemRequest
import ch.brickinventoryapp.contract.UpdateQuantityRequest
import ch.brickinventoryapp.contract.WantedItemRequest
import ch.brickinventoryapp.contract.testing.testAddMinifigResponse
import ch.brickinventoryapp.contract.testing.testAddPartResponse
import ch.brickinventoryapp.contract.testing.testAddSetResponse
import ch.brickinventoryapp.contract.testing.testFigValuationItem
import ch.brickinventoryapp.contract.testing.testGenericResponse
import ch.brickinventoryapp.contract.testing.testMinifigEditConflict
import ch.brickinventoryapp.contract.testing.testPartEditConflict
import ch.brickinventoryapp.contract.testing.testPartValuationItem
import ch.brickinventoryapp.contract.testing.testQuantityChanged
import ch.brickinventoryapp.contract.testing.testSetAggregate
import ch.brickinventoryapp.contract.testing.testWantedItemReply
import ch.brickinventoryapp.data.api.MinifigsApi
import ch.brickinventoryapp.data.api.PartsApi
import ch.brickinventoryapp.data.api.SetsApi
import ch.brickinventoryapp.data.local.SendOutcome
import ch.brickinventoryapp.data.local.ServerSender
import ch.brickinventoryapp.data.local.asSummary
import ch.brickinventoryapp.data.local.directWithPrecondition
import ch.brickinventoryapp.data.local.figureConflict
import ch.brickinventoryapp.data.local.partConflict
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.SetTotals
import ch.brickinventoryapp.model.domain.WantedRequest
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import retrofit2.Response
import java.lang.reflect.Proxy
import java.time.LocalDate

/**
 * The outbox's sender on the JVM: each edit goes out as the request that would have gone online,
 * with its Idempotency-Key and If-Match, and the answer becomes the verdict the run acts on — a
 * 409 edit_conflict with the server's state, a 404 on deleting as arrived, the new version for
 * the edits that follow. The APIs are proxies that record the call, no server and no OkHttp
 * stack, so pitest can run it (core-data, `data.local`).
 *
 * Counter-checks (run locally, each on its own):
 *   ifMatch() without quotes → red “an edit names the version it was made on”
 *   withPrecondition without the edit_conflict check → red “only a 409 edit_conflict is a conflict”
 *   withVersion() keeps a blank version → red “an accepted edit carries the new version”
 *   classifyError: `r.status in 400..499` → `401..499` → red “client errors are final, except those waiting helps”
 *   directWithPrecondition without reload() → red “a direct edit that collides is held and reloads”
 */
class ServerSenderTest {

    private val calls = mutableListOf<Pair<String, List<Any?>>>()
    private val answers = mutableMapOf<String, Response<*>>()

    private inline fun <reified T> api(): T = Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { proxy, m, args ->
        when (m.name) {
            "toString" -> "fake ${T::class.java.simpleName}"
            "hashCode" -> System.identityHashCode(proxy)
            "equals" -> proxy === args?.get(0)
            // The last argument of a suspend function is its continuation; the answer comes back without suspending.
            else -> {
                calls += m.name to args.orEmpty().dropLast(1)
                answers[m.name] ?: error("no answer for ${m.name}")
            }
        }
    } as T

    private val bench = OutboxBench()
    private val sender = ServerSender(api<SetsApi>(), api<PartsApi>(), api<MinifigsApi>(), bench.store, BrickJson)

    private fun send(e: Editing, key: String = "key-1") = runBlocking { sender.send(e, key) }

    private fun ok(body: Any) = Response.success(body)
    private fun error(code: Int, body: String = "") = Response.error<Any>(code, body.toResponseBody())
    private val conflictPart = BrickJson.encodeToString(
        testPartEditConflict(
            error = "geändert",
            code = "edit_conflict",
            current = testPartValuationItem(quantity = 9, unitPrice = 2.5, condition = Condition.USED, version = "v7")
        )
    )
    private val conflictFigure = BrickJson.encodeToString(
        testMinifigEditConflict(
            error = "geändert",
            code = "edit_conflict",
            current = testFigValuationItem(
                quantity = 2,
                condition = Condition.NEW,
                blFigNumber = "sw0001a"
            ).copy(unitPrice = 4.0, version = "")
        )
    )

    @Test
    fun `each edit goes out as its request with key and version`() {
        val price = Money(19_9900)
        answers["updateSetQuantity"] = ok(testQuantityChanged(success = true))
        answers["addSet"] = ok(testAddSetResponse(success = true))
        answers["createWantedItem"] = ok(testWantedItemReply(success = true))
        answers["deleteWantedItem"] = ok(testGenericResponse(success = true))
        answers["addPart"] = ok(testAddPartResponse(success = true))
        answers["updatePart"] = ok(testGenericResponse(success = true))
        answers["deletePart"] = ok(testGenericResponse(success = true))
        answers["addMinifig"] = ok(testAddMinifigResponse(success = true))
        answers["updateMinifig"] = ok(testGenericResponse(success = true))
        answers["deleteMinifig"] = ok(testGenericResponse(success = true))
        val change = QuantityChange(4, step = 1, unitPrice = price, condition = Condition.USED, blNumber = "sw0001a")
        val edits = listOf(
            Editing.SetQuantity("10305-1", -2),
            Editing.RecordSet(
                EntryRequest("10305-1", 2, price, Condition.NEW, 7, "Keller", CurrencyCode("EUR"), LocalDate.of(2026, 11, 30))
            ),
            Editing.CreateWantedItem(WantedRequest("21330-1", Condition.USED, 7)),
            Editing.DeleteWantedItem("21330-1", Condition.USED, 7),
            Editing.RecordPart(PartEntry("3001", 5, "Red", "C91A09", 3, price, Condition.NEW, 7, "Box")),
            Editing.EditPart("3001", 5, change, 7, base = "v1"),
            Editing.DeletePart("3001", 5, 7, base = "v1"),
            Editing.RecordFigure(FigureEntry("sw0001", "sw0001a", 2, price, Condition.USED, 7, "Box")),
            Editing.EditFigure("sw0001", change, 7, base = null),
            Editing.DeleteFigure("sw0001", 7, base = "v3"),
        )
        assertEquals(edits.map { SendOutcome.Accepted() }, edits.map { send(it) })
        val request = UpdateManualItemRequest(4, 1, 19.99, Condition.USED, "sw0001a")
        assertEquals(
            listOf(
                "updateSetQuantity" to listOf("10305-1", UpdateQuantityRequest(quantityDelta = -2), "key-1"),
                "addSet" to listOf(AddSetRequest("10305-1", 2, 19.99, Condition.NEW, 7, "Keller", "EUR", "2026-11-30"), "key-1"),
                "createWantedItem" to listOf(WantedItemRequest("21330-1", Condition.USED, 7), "key-1"),
                "deleteWantedItem" to listOf("21330-1", "U", 7, "key-1"),
                "addPart" to listOf(
                    AddPartRequest(
                        "3001", 5, "Red", "C91A09", 3, Condition.NEW, 19.99,
                        ownerUserId = 7, storage = "Box"
                    ),
                    "key-1"
                ),
                "updatePart" to listOf("3001", 5, request, 7, "key-1", "\"v1\""),
                "deletePart" to listOf("3001", 5, 7, "key-1", "\"v1\""),
                "addMinifig" to listOf(
                    AddMinifigRequest(
                        "sw0001", 2, Condition.USED, 19.99,
                        blFigNumber = "sw0001a", ownerUserId = 7, storage = "Box"
                    ),
                    "key-1"
                ),
                "updateMinifig" to listOf("sw0001", request, 7, "key-1", null),
                "deleteMinifig" to listOf("sw0001", 7, "key-1", "\"v3\""),
            ),
            calls
        )
    }

    @Test
    fun `client errors are final, except those waiting helps`() {
        val set = Editing.SetQuantity("10305-1", 1)
        val verdicts = listOf(400, 403, 499, 401, 408, 429, 500, 503).map { code ->
            answers["updateSetQuantity"] = error(code, """{"error":"nein $code"}""")
            code to send(set)
        }
        assertEquals(
            listOf(
                400 to SendOutcome.Rejected("nein 400", 400),
                403 to SendOutcome.Rejected("nein 403", 403),
                499 to SendOutcome.Rejected("nein 499", 499),
                401 to SendOutcome.Later,
                408 to SendOutcome.Later,
                429 to SendOutcome.Later,
                500 to SendOutcome.Later,
                503 to SendOutcome.Later,
            ),
            verdicts
        )
    }

    @Test
    fun `a refusal inside a success and an empty answer have arrived`() {
        answers["addSet"] = ok(testAddSetResponse(success = false))
        assertEquals(SendOutcome.Accepted(), send(Editing.RecordSet(EntryRequest("10305-1"))))
        answers["addPart"] = Response.success<Any>(null)
        assertEquals(SendOutcome.Accepted(), send(Editing.RecordPart(PartEntry("3001"))))
    }

    @Test
    fun `deleting what is gone has arrived`() {
        answers["deletePart"] = error(404)
        answers["deleteMinifig"] = error(404)
        answers["deleteWantedItem"] = error(404)
        assertEquals(SendOutcome.Accepted(), send(Editing.DeletePart("3001", 5, null)))
        assertEquals(SendOutcome.Accepted(), send(Editing.DeleteFigure("sw0001", null)))
        assertEquals(SendOutcome.Accepted(), send(Editing.DeleteWantedItem("21330-1", Condition.NEW, null)))
        answers["updatePart"] = error(404)
        assertEquals(
            "editing what is gone is refused",
            SendOutcome.Rejected("", 404),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null))
        )
        answers["deletePart"] = error(403)
        assertEquals(SendOutcome.Rejected("", 403), send(Editing.DeletePart("3001", 5, null)))
    }

    @Test
    fun `only a 409 edit_conflict is a conflict`() {
        answers["updatePart"] = error(409, conflictPart)
        assertEquals(
            SendOutcome.Conflict(EntryValues(9, Money(2_5000), Condition.USED, version = "v7")),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"))
        )
        answers["deletePart"] = error(409, conflictPart)
        assertEquals(
            SendOutcome.Conflict(EntryValues(9, Money(2_5000), Condition.USED, version = "v7")),
            send(Editing.DeletePart("3001", 5, null, "v1"))
        )
        answers["updateMinifig"] = error(409, conflictFigure)
        assertEquals(
            "a blank version is none",
            SendOutcome.Conflict(EntryValues(2, Money(4_0000), Condition.NEW, "sw0001a")),
            send(Editing.EditFigure("sw0001", QuantityChange(1), null, "v1"))
        )
        answers["deleteMinifig"] = error(409, conflictFigure)
        assertEquals(
            SendOutcome.Conflict(EntryValues(2, Money(4_0000), Condition.NEW, "sw0001a")),
            send(Editing.DeleteFigure("sw0001", null, "v1"))
        )
        answers["updatePart"] = error(409, """{"error":"gesperrt","code":"locked"}""")
        assertEquals(
            "another 409 is a refusal with its sentence",
            SendOutcome.Rejected("gesperrt", 409),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"))
        )
        answers["updatePart"] = error(409, """{"code":"edit_conflict","current":"kaputt"}""")
        assertEquals(
            "an unreadable state is a conflict without it",
            SendOutcome.Conflict(null),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"))
        )
    }

    @Test
    fun `an accepted edit carries the new version`() {
        answers["updatePart"] = ok(testGenericResponse(success = true, version = "v2"))
        val part = send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"), key = "p")
        answers["updateMinifig"] = ok(testGenericResponse(success = true, version = "f2"))
        val figure = send(Editing.EditFigure("sw0001", QuantityChange(1), null, "f1"), key = "f")
        answers["updatePart"] = ok(testGenericResponse(success = true, version = ""))
        val blank = send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"), key = "blank")
        answers["updatePart"] = error(500)
        val failed = send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"), key = "failed")
        assertEquals(
            listOf(SendOutcome.Accepted(version = "v2"), SendOutcome.Accepted(version = "f2"), SendOutcome.Accepted(), SendOutcome.Later),
            listOf(part, figure, blank, failed),
        )
    }

    @Test
    fun `a set added from the outbox brings its server row once`() = runBlocking {
        answers["addSet"] = ok(testAddSetResponse(success = true, setNumber = "7820-1"))
        answers["getSet"] = error(404)
        val record = Editing.RecordSet(EntryRequest("7820"))
        val accepted = sender.send(record, "s")
        assertEquals(SendOutcome.Accepted(createdSet = "7820-1"), accepted)
        sender.settled(record, accepted as SendOutcome.Accepted, "a")
        sender.settled(Editing.SetQuantity("7820-1", 1), accepted, "a")
        assertEquals(listOf("getSet" to listOf("7820-1")), calls.filter { it.first == "getSet" })
        answers["addSet"] = ok(testAddSetResponse(success = true, setNumber = ""))
        val blank = sender.send(record, "blank")
        assertEquals(SendOutcome.Accepted(), blank)
        sender.settled(record, blank as SendOutcome.Accepted, "a")
        assertEquals("without a number nothing to fetch", 1, calls.count { it.first == "getSet" })
    }

    @Test
    fun `a direct edit that collides is held and reloads`() = runBlocking {
        var reloads = 0
        val edit = Editing.EditPart("3001", 5, QuantityChange(1), null, "v1")
        val parts = api<PartsApi>()
        answers["updatePart"] = error(409, conflictPart)
        val r = bench.store.directWithPrecondition(BrickJson, edit, Json::partConflict, {
            reloads++
            Outcome.Success(Unit)
        }) {
            parts.updatePart("3001", 5, UpdateManualItemRequest(1), null, "k", "\"v1\"")
        }
        assertEquals("the screen still reports no save", 409, (r as Outcome.Failure.Server).status)
        assertEquals(1, reloads)
        assertEquals(listOf(edit), bench.outbox.heldItems().map { it.editing })
        assertEquals(EntryValues(9, Money(2_5000), Condition.USED, version = "v7"), bench.outbox.heldItems().single().server)

        answers["updatePart"] = error(422, """{"error":"nein"}""")
        bench.store.directWithPrecondition(BrickJson, edit, Json::partConflict, {
            reloads++
            Outcome.Success(Unit)
        }) {
            parts.updatePart("3001", 5, UpdateManualItemRequest(1), null, "k", "\"v1\"")
        }
        bench.area = null
        answers["updatePart"] = error(409, conflictPart)
        bench.store.directWithPrecondition(BrickJson, edit, Json::partConflict, {
            reloads++
            Outcome.Success(Unit)
        }) {
            parts.updatePart("3001", 5, UpdateManualItemRequest(1), null, "k", "\"v1\"")
        }
        assertEquals("a refusal and a conflict without account reload nothing", 1, reloads)
        assertEquals(1, bench.outbox.heldItems().size)
    }

    @Test
    fun `conflict bodies without a state give none`() {
        assertNull(BrickJson.partConflict("""{"success":false,"error":"x","code":"edit_conflict","current":null}"""))
        assertNull(BrickJson.figureConflict("kein json"))
        assertEquals(EntryValues(2, Money(4_0000), Condition.NEW, "sw0001a"), BrickJson.figureConflict(conflictFigure))
    }

    @Test
    fun `a purchase change brings the set's totals`() {
        val agg = testSetAggregate(
            setNumber = "10305-1",
            condition = Condition.NEW,
            usedCount = 2,
            conditions = listOf(Condition.NEW, Condition.USED),
            maxPurchasePrice = 120.0,
            avgPurchasePrice = 99.5
        )
        assertEquals(
            SetTotals("10305-1", Condition.NEW, listOf(Condition.NEW, Condition.USED), 2, Money(120_0000), Money(99_5000)),
            agg.asSummary()
        )
    }
}
