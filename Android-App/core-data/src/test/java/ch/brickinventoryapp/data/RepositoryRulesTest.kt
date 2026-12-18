package ch.brickinventoryapp.data

import ch.brickinventoryapp.contract.SetAggregate
import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.asSummary
import ch.brickinventoryapp.data.repository.classify
import ch.brickinventoryapp.data.repository.deleteClassify
import ch.brickinventoryapp.data.repository.ifMatch
import ch.brickinventoryapp.data.repository.partConflict
import ch.brickinventoryapp.data.repository.rememberOrder
import ch.brickinventoryapp.data.repository.safeCall
import ch.brickinventoryapp.data.repository.setOrder
import ch.brickinventoryapp.data.repository.sorted
import ch.brickinventoryapp.data.repository.withPrecondition
import ch.brickinventoryapp.data.session.ExpiredState
import ch.brickinventoryapp.data.session.PasswordRequiredState
import ch.brickinventoryapp.data.session.RightsState
import ch.brickinventoryapp.data.session.SecondFactorState
import ch.brickinventoryapp.dataapi.session.ExpiryReason
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.util.PlaintextRejected
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Response
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.time.Instant

/**
 * The rules every repository shares (data.repository) and the session's signals (data.session), without a server:
 * how a response becomes an Outcome, how the outbox judges it, how the offline list sorts like the server, and what
 * an edit sends. pitest mutates these packages (core-data/build.gradle.kts); this test is what kills the mutants.
 *
 * Counter-checks (by hand, not run in this change):
 *   A  classifyError without 401/408/429 in the exception set → red „a status the server may judge again …“;
 *   B  deleteClassify without its 404 branch → red „deleting what is gone has arrived“;
 *   C  safeCall catching PlaintextRejected only after IOException → red „plaintext is refused for good“ (Network);
 *   D  setOrder YEAR with `reverseOrder` dropped → red „the offline set list sorts like the server“;
 *   E  withPrecondition passing the 409 on without reading the code → red „an edit conflict comes back …“;
 *   F  PartEntry.asRequest without `storage` → red „an edit sends every value it holds“.
 */
class RepositoryRulesTest {

    private val json = "application/json".toMediaType()

    private fun set(number: String, name: String?, year: Int?, quantity: Int, price: Long?, added: Long?) =
        SetView(
            setNumber = number,
            name = name,
            year = year,
            quantity = quantity,
            maxPurchasePrice = price?.let { Money(it) },
            addedAt = added?.let { Instant.ofEpochSecond(it) }
        )

    private fun wanted(number: String, name: String, year: Int, price: Long, created: Long) =
        WantedItemView(setNumber = number, name = name, year = year, marketPrice = Money(price), createdAt = Instant.ofEpochSecond(created))

    @Test
    fun `the offline set list sorts like the server`() {
        // Server default (newest first) is the input order; equal values keep it.
        val sets = listOf(
            set("75192-1", "Falcon", 2017, 1, 80_0000, 300),
            set("10294-1", null, null, 3, null, null),
            set("42115-1", "lamborghini", 2020, 2, 30_0000, 100),
        )
        fun order(sort: SetSort?) = sets.sorted(setOrder(sort)).map { it.setNumber }
        assertEquals(listOf("75192-1", "10294-1", "42115-1"), order(null))
        assertEquals(listOf("75192-1", "10294-1", "42115-1"), order(SetSort.NEWEST))
        assertEquals(listOf("42115-1", "75192-1", "10294-1"), order(SetSort.OLDEST))
        assertEquals(listOf("75192-1", "42115-1", "10294-1"), order(SetSort.NAME))
        assertEquals(listOf("10294-1", "42115-1", "75192-1"), order(SetSort.NUMBER))
        assertEquals(listOf("42115-1", "75192-1", "10294-1"), order(SetSort.YEAR))
        assertEquals(listOf("75192-1", "42115-1", "10294-1"), order(SetSort.PRICE_DESCENDING))
        assertEquals(listOf("10294-1", "42115-1", "75192-1"), order(SetSort.PRICE_ASCENDING))
        assertEquals(listOf("10294-1", "42115-1", "75192-1"), order(SetSort.QUANTITY_DESCENDING))
        assertEquals(listOf("75192-1", "42115-1", "10294-1"), order(SetSort.QUANTITY_ASCENDING))
    }

    @Test
    fun `the offline wanted list sorts like the server, by market price`() {
        val wanted = listOf(
            wanted("75192-1", "Falcon", 2017, 900_0000, 300),
            WantedItemView(setNumber = "10294-1"),
            wanted("42115-1", "lamborghini", 2020, 400_0000, 100),
        )
        fun order(sort: WantedSort?) = wanted.sorted(rememberOrder(sort)).map { it.setNumber }
        assertEquals(listOf("75192-1", "10294-1", "42115-1"), order(WantedSort.NEWEST))
        assertEquals(listOf("42115-1", "75192-1", "10294-1"), order(WantedSort.OLDEST))
        assertEquals(listOf("75192-1", "42115-1", "10294-1"), order(WantedSort.NAME))
        assertEquals(listOf("10294-1", "42115-1", "75192-1"), order(WantedSort.NUMBER))
        assertEquals(listOf("42115-1", "75192-1", "10294-1"), order(WantedSort.YEAR))
        assertEquals(listOf("75192-1", "42115-1", "10294-1"), order(WantedSort.PRICE_DESCENDING))
        assertEquals(listOf("42115-1", "75192-1", "10294-1"), order(WantedSort.PRICE_ASCENDING))
    }

    @Test
    fun `a status the server may judge again goes out later, a verdict discards the edit`() {
        assertEquals(SendOutcome.Accepted(), classify(Outcome.Success(Unit)))
        assertEquals("a 2xx without body has arrived", SendOutcome.Accepted(), classify(Outcome.Failure.EmptyResponse()))
        assertEquals(SendOutcome.Rejected("no", 422), classify(Outcome.Failure.Server(422, "no")))
        assertEquals(SendOutcome.Rejected("refused", null), classify(Outcome.Failure.Refusal("refused")))
        for (status in listOf(401, 408, 429, 500, 503)) {
            assertEquals("status $status", SendOutcome.Later, classify(Outcome.Failure.Server(status)))
        }
        val later = listOf(
            Outcome.Failure.Rejected(),
            Outcome.Failure.Network(),
            Outcome.Failure.Timeout,
            Outcome.Failure.Cancelled,
            Outcome.Failure.Plaintext,
            Outcome.Failure.Unknown()
        )
        for (failure in later) assertEquals("$failure", SendOutcome.Later, classify(failure))
    }

    @Test
    fun `deleting what is gone has arrived`() {
        assertEquals(SendOutcome.Accepted(), deleteClassify(Outcome.Failure.Server(404)))
        assertEquals(SendOutcome.Rejected("", 403), deleteClassify(Outcome.Failure.Server(403)))
        assertEquals(SendOutcome.Later, deleteClassify(Outcome.Failure.Network()))
    }

    @Test
    fun `transport failures become outcomes, a cancellation passes through`() = runBlocking {
        suspend fun failing(e: Exception) = safeCall<Unit> { throw e }
        assertEquals(Outcome.Failure.Network(), failing(UnknownHostException("brick.example")))
        assertEquals(Outcome.Failure.Network(), failing(ConnectException("refused")))
        assertEquals(Outcome.Failure.Timeout, failing(SocketTimeoutException("slow")))
        assertEquals(Outcome.Failure.Network(technical = "reset"), failing(IOException("reset")))
        assertEquals(Outcome.Failure.Unknown(technical = "bug"), failing(IllegalStateException("bug")))
        val cancelled = runCatching { failing(CancellationException("left the screen")) }.exceptionOrNull()
        assertTrue("$cancelled", cancelled is CancellationException)
    }

    @Test
    fun `plaintext is refused for good`() = runBlocking {
        assertEquals(Outcome.Failure.Plaintext, safeCall<Unit> { throw PlaintextRejected("nas.local") })
        assertFalse(Outcome.Failure.Plaintext.transient)
    }

    @Test
    fun `statuses carry the server's sentence and code`() = runBlocking {
        val body = """{"error":"Bitte erneut anmelden","code":"edit_conflict"}""".toResponseBody(json)
        assertEquals(
            Outcome.Failure.Rejected("Bitte erneut anmelden", ErrorCode.EDIT_CONFLICT),
            safeCall<Unit> { Response.error(401, body) }
        )
        val server = safeCall<Unit> { Response.error(503, "not json".toResponseBody(json)) }
        assertEquals(Outcome.Failure.Server(503, "", null), server)
        assertEquals(Outcome.Failure.EmptyResponse(), safeCall<Unit> { Response.success(null) })
        assertEquals(Outcome.Success("ok"), safeCall { Response.success("ok") })
    }

    @Test
    fun `an edit conflict comes back as a conflict, another 409 as the classifier says`() = runBlocking {
        assertEquals("\"v3\"", ifMatch("v3"))
        assertNull("without a version no precondition", ifMatch(null))
        val conflict = """{"success":false,"error":"changed","code":"edit_conflict","current":null}"""
        val (sent, outcome) = BrickJson.withPrecondition<Unit>({ partConflict(it) }, ::classify) {
            Response.error(409, conflict.toResponseBody(json))
        }
        assertEquals(SendOutcome.Conflict(null), sent)
        assertEquals(409, (outcome as Outcome.Failure.Server).status)
        val (other, _) = BrickJson.withPrecondition<Unit>({ partConflict(it) }, ::classify) {
            Response.error(409, """{"error":"taken","code":"duplicate"}""".toResponseBody(json))
        }
        assertEquals(SendOutcome.Rejected("taken", 409), other)
    }

    @Test
    fun `an edit sends every value it holds`() {
        val part = PartEntry("3001", 5, "Red", "C91A09", 4, Money(1250), Condition.USED, owner = 7, storageLocation = "Box A").asRequest()
        assertEquals(
            listOf<Any?>("3001", 5, "Red", "C91A09", 4, 0.125, Condition.USED, 7, "Box A"),
            listOf(
                part.partNumber, part.colorId, part.colorName, part.colorHex, part.quantity, part.unitPrice, part.condition, part.ownerUserId,
                part.storage
            )
        )
        val change = QuantityChange(
            quantity = 3,
            step = -1,
            unitPrice = Money(5000),
            condition = Condition.NEW,
            blNumber = "sw0001"
        ).asRequest()
        assertEquals(
            listOf<Any?>(3, -1, 0.5, Condition.NEW, "sw0001"),
            listOf(change.quantity, change.quantityDelta, change.unitPrice, change.condition, change.blFigNumber)
        )
        val totals = SetAggregate("75192-1", Condition.NEW, 2, 1, listOf(Condition.NEW, Condition.USED), 799.99, 650.5, 1300.0).asSummary()
        assertEquals(Money(799_9900), totals.highestPurchasePrice)
        assertEquals(Money(650_5000), totals.purchasePriceCut)
        assertEquals(1, totals.used)
        assertEquals(listOf(Condition.NEW, Condition.USED), totals.states)
    }

    @Test
    fun `the session's signals rise on report and fall when acknowledged`() {
        val rights = RightsState().apply { report() }
        assertTrue(rights.revoked.value)
        rights.acknowledge()
        assertFalse(rights.revoked.value)
        val password = PasswordRequiredState().apply { report() }
        val factor = SecondFactorState().apply { report() }
        assertTrue(password.needed.value && factor.needed.value)
        password.done()
        factor.done()
        assertFalse(password.needed.value || factor.needed.value)
        val expired = ExpiredState()
        expired.notifyExpired(ExpiryReason.entries.last())
        assertTrue(expired.expired.value)
        assertEquals(ExpiryReason.entries.last(), expired.reason)
        expired.acknowledge()
        assertFalse(expired.expired.value)
    }
}
