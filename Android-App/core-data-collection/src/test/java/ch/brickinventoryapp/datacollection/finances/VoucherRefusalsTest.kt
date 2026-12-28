package ch.brickinventoryapp.datacollection.finances

import ch.brickinventoryapp.datacollection.testing.testVouchersRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.VoucherStorage
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What balance query and PDF import make of the server's refusals: a deferred query (interval, bot guard, account
 * limit) is an answer with reason and wait time for the pass over all cards; any other 429 stays an error with
 * sentence and code; a PDF read in part prefills the form, one over the page limit is an error.
 *
 * Counter-checks:
 *   A  balance() branched by status 429 instead of by code → red “another 429 stays an error …”
 *   B  balance() not passing the read body anew → red “another 429 …” (code missing)
 *   C  the serialization plugin missing in this module (BalanceRefusal without serializer) → red “a deferred
 *      balance query …” (measured 19.12.2026, after the cut of core-data)
 *   D  isAccountLimit() left out → red “a deferred balance query …” (konto came back as an error)
 *   E  the page limit missed in fromPdf() → red “a PDF above the page limit …” (a half-read PDF instead)
 */
class VoucherRefusalsTest {

    private val server = MockWebServer().apply { start() }
    private val vouchers = testVouchersRepository(TestApi.forTarget(server))

    @After
    fun tearDown() = server.shutdown()

    private fun refuse(body: String, status: Int) = server.enqueue(TestApi.response(body, status))

    @Test
    fun `a deferred balance query is an answer with reason and wait time`() = runTest {
        refuse("""{"success":false,"code":"balance_interval","error":"Bitte warten","reason":"abstand","waitSeconds":30}""", 429)
        refuse("""{"success":false,"code":"balance_bot_protection","reason":"botschutz","waitSeconds":600}""", 429)
        refuse("""{"success":false,"code":"too_many_requests","reason":"konto","waitSeconds":1800}""", 429)
        for ((reason, wait) in listOf("abstand" to 30, "botschutz" to 600, "konto" to 1800)) {
            val r = vouchers.balance(1)
            assertTrue("The waiting time got lost: $r", r is Outcome.Success)
            val info = (r as Outcome.Success).data
            assertFalse(info.success)
            assertEquals(reason, info.reason)
            assertEquals(wait, info.waitSeconds)
        }
    }

    @Test
    fun `another 429 stays an error with sentence and code`() = runTest {
        refuse("""{"success":false,"code":"too_many_requests","error":"Zu viele Anfragen"}""", 429)
        val e = vouchers.balance(1) as Outcome.Failure
        assertEquals(ErrorCode.TOO_MANY_REQUESTS, e.code)
        assertEquals("Zu viele Anfragen", e.message)
    }

    @Test
    fun `a PDF read in part prefills the form`() = runTest {
        refuse("""{"success":false,"parsed":{"number":"6000111122223333","pin":null,"currency":"CHF"}}""", 422)
        val r = vouchers.fromPdf("karte.pdf", "application/pdf", byteArrayOf(37, 80, 68, 70), null, null, null, null)
        val incomplete = (r as Outcome.Success).data as VoucherStorage.Incomplete
        assertEquals("6000111122223333", incomplete.number)
        assertEquals(null, incomplete.pin)
    }

    @Test
    fun `a PDF above the page limit is an error with sentence and code, not a half-read one`() = runTest {
        refuse("""{"success":false,"code":"pdf_too_many_pages","error":"Das PDF hat 40 Seiten, höchstens 20 sind möglich."}""", 422)
        val e = vouchers.fromPdf("karten.pdf", "application/pdf", byteArrayOf(37, 80, 68, 70), null, null, null, null)
        assertTrue("$e", e is Outcome.Failure.Server)
        e as Outcome.Failure.Server
        assertEquals(ErrorCode.PDF_TOO_MANY_PAGES, e.code)
        assertEquals("Das PDF hat 40 Seiten, höchstens 20 sind möglich.", e.message)
        assertEquals(422, e.status)
    }
}
