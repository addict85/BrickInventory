package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.contract.UpdateManualItemRequest
import ch.brickinventoryapp.contract.testing.testAddSetResponse
import ch.brickinventoryapp.contract.testing.testFigValuationItem
import ch.brickinventoryapp.contract.testing.testGenericResponse
import ch.brickinventoryapp.contract.testing.testMinifigEditConflict
import ch.brickinventoryapp.contract.testing.testPartEditConflict
import ch.brickinventoryapp.contract.testing.testPartValuationItem
import ch.brickinventoryapp.contract.testing.testSetAggregate
import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.data.repository.asSummary
import ch.brickinventoryapp.data.repository.directWithPrecondition
import ch.brickinventoryapp.data.repository.figureConflict
import ch.brickinventoryapp.data.repository.partConflict
import ch.brickinventoryapp.dataremote.api.PartsApi
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.client.OutboxItemApi
import ch.brickinventoryapp.dataremote.testing.testSession
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.SetTotals
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.trust.SessionBound
import ch.brickinventoryapp.offline.CreatedSet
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

/**
 * The outbox's sender on the JVM: the answer to a single request becomes the verdict the run acts on (the
 * requests themselves: OutboxRequestTest) — a
 * 409 edit_conflict with the server's state, a 404 on deleting as arrived, the new version for
 * the edits that follow. The APIs are proxies that record the call, no server and no OkHttp
 * stack, so pitest can run it (core-data-sync).
 *
 * Counter-checks (run locally, each on its own):
 *   conflictOf() without the edit_conflict check → red “only a 409 edit_conflict is a conflict”
 *   text() keeps a blank value → red “an accepted edit carries the new version”
 *   P  send() without the check for a foreign 2xx page (27.12.2026) → red “a page that is not the server's …”
 *   R  answerOf() judging a 4xx without the server's body → red “a proxy's refusal is no verdict …”
 *   S  sendBatch() reading every 404 as „no route“ → red there too
 *   T  classifyError without IDEMPOTENCY_RUNNING and 426 → red “a request still running …”
 *   Q  galleryRow() without the session → red “the rows fetched after a send …”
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
    private val sender = ServerSender(api<SetsApi>(), api<OutboxItemApi>(), bench.store, BrickJson, testSession)

    private fun send(e: Editing, key: String = "key-1") = runBlocking { sender.send(e, key) }

    private inline fun <reified T> ok(body: T) = Response.success(BrickJson.encodeToString(body).toResponseBody())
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
    fun `the rows fetched after a send ask under the session it was sent in`() = runBlocking {
        answers["getSet"] = Response.error<Any>(503, "".toResponseBody())
        val bound = sender.forThisSession()
        bound.adopt(CreatedSet("k", "6000", "6000-1"), "a")
        bound.adoptAccepted(Editing.SetQuantity("10305-1", 1), SendOutcome.Accepted(), "a")
        val now = testSession.now().generation
        assertEquals(listOf<Any?>(now, now), calls.map { (it.second[1] as? SessionBound)?.generation })
    }

    @Test
    fun `client errors are final, except those waiting helps`() {
        val set = Editing.SetQuantity("10305-1", 1)
        val verdicts = listOf(400, 403, 499, 401, 408, 429, 500, 503).map { code ->
            answers["put"] = error(code, """{"success":false,"error":"nein $code"}""")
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
        answers["post"] = ok(testAddSetResponse(success = false))
        assertEquals(SendOutcome.Accepted(), send(Editing.RecordSet(EntryRequest("10305-1"))))
        answers["post"] = Response.success("".toResponseBody())
        assertEquals(SendOutcome.Accepted(), send(Editing.RecordPart(PartEntry("3001"))))
    }

    @Test
    fun `a page that is not the server's has not arrived`() {
        answers["put"] = Response.success("<html>Anmelden beim Hotspot</html>".toResponseBody())
        assertEquals(SendOutcome.Later, send(Editing.SetQuantity("10305-1", 1)))
    }

    @Test
    fun `deleting what is gone has arrived`() {
        val gone = """{"success":false,"error":"weg","code":"part_not_manual"}"""
        val deletions = listOf(
            Editing.DeletePart("3001", 5, null),
            Editing.DeleteFigure("sw0001", null),
            Editing.DeleteWantedItem("21330-1", Condition.NEW, null),
        )
        for (e in deletions) {
            // A body is read once: every request gets its own.
            answers["delete"] = error(404, gone)
            assertEquals(SendOutcome.Accepted(), send(e))
        }
        answers["put"] = error(404, gone)
        assertEquals(
            "editing what is gone is refused",
            SendOutcome.Rejected("weg", 404),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null))
        )
        answers["delete"] = error(403, """{"success":false,"error":"nein"}""")
        assertEquals(SendOutcome.Rejected("nein", 403), send(Editing.DeletePart("3001", 5, null)))
    }

    /** Traefik without a route, a gateway's JSON, an empty body: the server was never asked. */
    @Test
    fun `a proxy's refusal is no verdict, neither on a change nor on a deletion`() {
        for (body in listOf("404 page not found", "", """{"message":"no Route matched"}""", "[]")) {
            answers["put"] = error(404, body)
            assertEquals(body, SendOutcome.Later, send(Editing.SetQuantity("10305-1", 1)))
            assertEquals(body, SendOutcome.Later, send(Editing.SetMissing("10305-1", MissingParts())))
            answers["delete"] = error(404, body)
            assertEquals(body, SendOutcome.Later, send(Editing.DeletePart("3001", 5, null)))
            answers["postOutboxBatch"] = error(404, body)
            assertEquals(
                body,
                listOf(SendOutcome.Later),
                runBlocking { sender.sendBatch(listOf(Editing.SetQuantity("10305-1", 1) to "k")) }
            )
        }
        answers["postOutboxBatch"] = error(404, """{"success":false,"error":"Not found"}""")
        assertNull("a server without the route", runBlocking { sender.sendBatch(listOf(Editing.SetQuantity("10305-1", 1) to "k")) })
    }

    @Test
    fun `a request still running and an app too old wait, an edit already sent is named`() {
        answers["put"] = error(409, """{"success":false,"error":"x","code":"idempotency_running"}""")
        assertEquals(SendOutcome.Later, send(Editing.SetQuantity("10305-1", 1)))
        answers["put"] = error(426, """{"success":false,"error":"x","code":"app_too_old"}""")
        assertEquals(SendOutcome.Later, send(Editing.SetQuantity("10305-1", 1)))
        answers["put"] = error(409, """{"success":false,"error":"x","code":"idempotency_not_repeatable"}""")
        assertEquals(SendOutcome.Rejected("x", 409, alreadySent = true), send(Editing.SetQuantity("10305-1", 1)))
    }

    @Test
    fun `only a 409 edit_conflict is a conflict`() {
        answers["put"] = error(409, conflictPart)
        assertEquals(
            SendOutcome.Conflict(EntryValues(9, Money(2_5000), Condition.USED, version = "v7")),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"))
        )
        answers["delete"] = error(409, conflictPart)
        assertEquals(
            SendOutcome.Conflict(EntryValues(9, Money(2_5000), Condition.USED, version = "v7")),
            send(Editing.DeletePart("3001", 5, null, "v1"))
        )
        answers["put"] = error(409, conflictFigure)
        assertEquals(
            "a blank version is none",
            SendOutcome.Conflict(EntryValues(2, Money(4_0000), Condition.NEW, "sw0001a")),
            send(Editing.EditFigure("sw0001", QuantityChange(1), null, "v1"))
        )
        answers["delete"] = error(409, conflictFigure)
        assertEquals(
            SendOutcome.Conflict(EntryValues(2, Money(4_0000), Condition.NEW, "sw0001a")),
            send(Editing.DeleteFigure("sw0001", null, "v1"))
        )
        answers["put"] = error(409, """{"error":"gesperrt","code":"locked"}""")
        assertEquals(
            "another 409 is a refusal with its sentence",
            SendOutcome.Rejected("gesperrt", 409),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"))
        )
        answers["put"] = error(409, """{"code":"edit_conflict","current":"kaputt"}""")
        assertEquals(
            "an unreadable state is a conflict without it",
            SendOutcome.Conflict(null),
            send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"))
        )
    }

    @Test
    fun `an accepted edit carries the new version`() {
        answers["put"] = ok(testGenericResponse(success = true, version = "v2"))
        val part = send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"), key = "p")
        answers["put"] = ok(testGenericResponse(success = true, version = "f2"))
        val figure = send(Editing.EditFigure("sw0001", QuantityChange(1), null, "f1"), key = "f")
        answers["put"] = ok(testGenericResponse(success = true, version = ""))
        val blank = send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"), key = "blank")
        answers["put"] = error(500)
        val failed = send(Editing.EditPart("3001", 5, QuantityChange(1), null, "v1"), key = "failed")
        assertEquals(
            listOf(SendOutcome.Accepted(version = "v2"), SendOutcome.Accepted(version = "f2"), SendOutcome.Accepted(), SendOutcome.Later),
            listOf(part, figure, blank, failed),
        )
    }

    @Test
    fun `a set added from the outbox brings its server row once`() = runBlocking {
        answers["post"] = ok(testAddSetResponse(success = true, setNumber = "7820-1"))
        answers["getSet"] = error(404)
        val record = Editing.RecordSet(EntryRequest("7820"))
        assertEquals(SendOutcome.Accepted(createdSet = "7820-1"), sender.send(record, "s"))
        sender.adopt(CreatedSet("s", "7820", "7820-1"), "a")
        assertEquals(listOf("getSet" to listOf("7820-1", null)), calls.filter { it.first == "getSet" })
        answers["post"] = ok(testAddSetResponse(success = true, setNumber = ""))
        assertEquals("without a number nothing to adopt", SendOutcome.Accepted(), sender.send(record, "blank"))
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
