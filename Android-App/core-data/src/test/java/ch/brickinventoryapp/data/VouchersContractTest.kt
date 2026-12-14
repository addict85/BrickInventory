package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.data.finances.VouchersRepositoryImpl
import ch.brickinventoryapp.data.testing.PathServer
import ch.brickinventoryapp.data.testing.TestApi
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.VoucherInfo
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Vouchers — LEGO gift cards in one's own profile.
 *
 * Vouchers are entered by hand with number, PIN and amount or read from the PDF;
 * both are done by the server, the app only calls its services.
 *
 * ── What this test checks, and what NOT ─────────────────────────────────────
 *
 * Addresses and store run against a test server; the order on the More page runs in the app
 * (MorePageTest). What the routes DO — who may see which voucher,
 * how the three values come out of the PDF — is checked by the server against a real
 * database (Web-App/test/vouchers/vouchers-db.test.js) and needs no
 * second, weaker version here.
 *
 * Here stands the one statement that is provable ONLY on this side: that
 * the app uses the same services and builds none of its own — that drifts apart
 * most easily.
 *
 * Counter-checks:
 *  - withoutSecret() returns the voucher unchanged → red “the stored list holds neither …”.
 *  - @PUT("api/v2/vouchers/{id}") to POST → red “the app calls the same addresses as the web app”.
 *  - plaintext() sends a password again → red “deleting, plaintext and PDF release send a
 *    body without password or code” (patch vouchers-plaintext-with-password).
 *  - pdfRelease() calls the route of the single PDF (with id 0) for id=null → red
 *    “the app calls the same addresses as the web app”.
 *  - create() without `.refreshed()` (patch vouchers-write-without-refresh) → red
 *    “a saved voucher reaches the observed list …” and “the app calls the same addresses …”.
 */
class VouchersContractTest {

    /** Vouchers against a test server, on a store whose rows the test reads. */
    private fun <T> withServer(block: (PathServer, VouchersRepository, StorageInventory) -> T): T {
        val paths = PathServer(
            "/api/v2/vouchers" to """{"success":true,"vouchers":[
            {"id":5,"number":"1234-5678","pin":"9876","amount":50.0,"currency":"CHF"}]}"""
        )
        val inventory = StorageInventory()
        val store = testOfflineStore(inventory, OutboxStorage(), { "test" }, OutboxPlanner {})
        try {
            return block(paths, VouchersRepositoryImpl(TestApi.forTarget(paths.server), store, RetryPolicy.ONCE, BrickJson), inventory)
        } finally {
            paths.server.shutdown()
        }
    }

    /** Everything the store holds, as text. */
    private fun stored(inventory: StorageInventory) = runBlocking {
        StockKind.entries.flatMap { inventory.read("test", it).list }.joinToString("\n") { it.content }
    }

    /**
     * ONE service in the backend, both apps on it — the service `src/vouchers/service.ts`.
     * Other addresses would mean two implementations.
     */
    @Test
    fun `the app calls the same addresses as the web app`() = withServer { paths, repo, _ ->
        val g = VoucherInfo(number = "1234-5678", pin = "9876", amount = Money.from(50.0)!!, currency = CurrencyCode.CHF)
        runBlocking {
            repo.refreshVouchers()
            repo.create(g)
            repo.edit(5, g)
            repo.deleteVoucher(5)
            repo.fromPdf("karte.pdf", "application/pdf", byteArrayOf(1, 2, 3))
            repo.plaintext(5)
            repo.pdfRelease(5)
            repo.pdfRelease(null)
        }
        // A saved change fetches the list again (GET): the store is what the screen shows. Only the
        // create succeeds here; the test server knows no other address of a card.
        assertEquals(
            listOf(
                "GET /api/v2/vouchers", "POST /api/v2/vouchers", "GET /api/v2/vouchers", "PUT /api/v2/vouchers/5",
                "DELETE /api/v2/vouchers/5", "POST /api/v2/vouchers/pdf", "POST /api/v2/vouchers/5/plaintext",
                "POST /api/v2/vouchers/5/pdf-grant", "POST /api/v2/vouchers/export/pdf-grant"
            ),
            paths.requests.toList()
        )
    }

    /** The server still parses a JSON body; the login is enough, so it holds no secret. */
    @Test
    fun `deleting, plaintext and PDF release send a body without password or code`() = withServer { paths, repo, _ ->
        runBlocking {
            repo.deleteVoucher(5)
            repo.plaintext(5)
            repo.pdfRelease(5)
            repo.pdfRelease(null)
        }
        assertEquals(4, paths.bodyBytes.size)
        for ((i, k) in paths.bodyBytes.withIndex()) {
            val o = JSONObject(k)
            assertTrue("${paths.requests[i]}: password", o.isNull("password"))
            assertTrue("${paths.requests[i]}: code", o.isNull("code"))
        }
    }

    /**
     * The store keeps the list for offline use, but only the last four digits and no PIN; the
     * plaintext call does not touch the store at all.
     */
    @Test
    fun `the stored list holds neither the full number nor the PIN`() = withServer { _, repo, inventory ->
        runBlocking { repo.refreshVouchers() }
        val text = stored(inventory)
        assertTrue("the list is not stored at all: $text", "5678" in text)
        assertTrue("number or PIN in the store: $text", "1234-5678" !in text && "9876" !in text)
    }

    /**
     * A saved voucher reaches the stored list by itself, so every observer sees it; online the
     * server's mask lies over the stored number, which keeps only the last four digits.
     */
    @Test
    fun `a saved voucher reaches the observed list without a reload`() = withServer { paths, repo, _ ->
        val g = VoucherInfo(number = "1234-5678", pin = "9876", amount = Money.from(50.0)!!, currency = CurrencyCode.CHF)
        runBlocking {
            assertEquals(emptyList<Int>(), repo.observeVouchers().first().list.map { it.id })
            repo.create(g)
            val shown = repo.observeVouchers().first().list.single()
            assertEquals(5, shown.id)
            assertEquals("the server's mask while online", "1234-5678", shown.number)
        }
        assertEquals(listOf("POST /api/v2/vouchers", "GET /api/v2/vouchers"), paths.requests.toList())
    }
}
