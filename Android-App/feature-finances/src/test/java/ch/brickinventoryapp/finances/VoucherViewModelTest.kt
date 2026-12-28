package ch.brickinventoryapp.finances

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.testing.testVouchersRepository
import ch.brickinventoryapp.dataremote.testing.RowsServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.finances.ui.viewmodel.VoucherViewModel
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.NumbersTexts
import ch.brickinventoryapp.state.testing.testSession
import ch.brickinventoryapp.uistate.loading
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * The voucher ViewModel, in step against answers in a fixed order; its texts come through an
 * interface instead of the Context.
 *
 * Counter-checks:
 *  - In VoucherEditing.persist() the 422 takeover removed (message only): "what was read from the PDF ends up in the form" red — number empty.
 *  - The PDF check `type != "application/pdf"` removed: "a non-PDF file does not go to the server" red — one fetch instead of none.
 *  - In the finally of VoucherBalances.queryAll() back to `load()` instead of
 *    `loadVouchers()`: "a cancelled run cleans up and reloads" red — the
 *    cancelled coroutine no longer loads (two fetches instead of three).
 *  - patch voucher-form-not-saved: keepForm() no longer writes the amount →
 *    red "amount and currency survive a process death, number and PIN do not".
 *  - patch voucher-number-saved: keepForm() also writes the number → red in
 *    the same test (the handle holds a secret).
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   G  handleResponse() without clear() on success → red “a typed voucher is created …” (number kept)
 *   H  the plural branch never taken (`takeIf { it.newValue == -1 }`) → red “a PDF with several cards …”
 *   I  the failure branch shows vouchers_saved → red “a refused save …”
 *   J  queryOne() aborting the pass on any refusal with a sentence → red “a refused card does not stop the pass …”
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   voucher-account-limit-ignored  the server account limit does not abort the balance pass
 *       → red “the account limit aborts the pass”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class VoucherViewModelTest {

    private val clock = TestCoroutineScheduler()
    private val tick = UnconfinedTestDispatcher(clock)
    private lateinit var server: RowsServer
    private lateinit var cacheDir: File
    private lateinit var channel: MessageChannel
    private lateinit var vm: VoucherViewModel
    private val saved = SavedStateHandle()

    private fun voucherVm(handle: SavedStateHandle) = VoucherViewModel(
        repo = testVouchersRepository(server.api),
        texts = NumbersTexts,
        reader = object : FileReader { override suspend fun read(file: FileRef): Pair<String?, ByteArray>? = null },
        messages = channel,
        account = testAccountRepository(server.api),
        saved = handle,
        session = testSession(),
        passkeyOrigin = testPasskeyOrigin()
    )

    private fun response(body: String, code: Int = 200) = TestApi.response(body, code)

    /** Without advancing the clock: a server wait period visibly stays put. */
    private fun until(was: String, condition: () -> Boolean) {
        clock.runCurrent()
        assertTrue(was, condition())
    }

    private val twoCards = """{"success":true,"vouchers":[
        {"id":1,"number":"6000111122223333","pin":"1234","amount":50,"currency":"CHF"},
        {"id":2,"number":"6000444455556666","pin":"5678","amount":25.5,"currency":"EUR"}]}"""

    @Before
    fun setUp() {
        Dispatchers.setMain(tick)
        server = RowsServer()
        cacheDir = File(System.getProperty("java.io.tmpdir"), "bim-gut-${System.nanoTime()}")
        cacheDir.mkdirs()
        channel = MessageQueue()
        vm = voucherVm(saved)
    }

    @After
    fun tearDown() {
        server.shutdown()
        server.checkReadIn()
        cacheDir.deleteRecursively()
        Dispatchers.resetMain()
    }

    @Test
    fun `amount and currency survive a process death, number and PIN do not`() {
        vm.form.setField(number = "6000111122223333", pin = "1234", amount = "12,5", currency = "EUR")
        clock.runCurrent()
        val values = saved.keys().map { saved.get<Any?>(it) }
        assertTrue("no secret in the saved state: $values", values.none { it == "6000111122223333" || it == "1234" })

        val again = voucherVm(saved.afterProcessDeath())
        clock.runCurrent()
        val s = again.state.value
        assertEquals(listOf("12,5", "EUR", "", ""), listOf(s.amount, s.currency, s.number, s.pin))
    }

    @Test
    fun `the list is loaded and a voucher is fetched into the form`() {
        vm.shown(server, twoCards)
        until("list") { vm.state.value.vouchers.size == 2 && !vm.state.value.fetch.loading }

        vm.form.edit(1)
        val s = vm.state.value
        assertEquals(1, s.edited)
        assertEquals("6000111122223333", s.number)
        // Whole amounts without ".0" — what stands in the field is what the user keeps typing.
        assertEquals("50", s.amount)
        vm.form.edit(2)
        assertEquals("25.5", vm.state.value.amount)
        assertEquals("EUR", vm.state.value.currency)
    }

    @Test
    fun `what was read from the PDF lands in the form`() {
        vm.shown(server)
        server.enqueue(
            response(
                """{"success":false,"error":"Betrag fehlt",
            "parsed":{"number":"6000999988887777","pin":"4321","currency":"EUR"}}""",
                422
            )
        )
        vm.form.persist { "application/pdf" to byteArrayOf(37, 80, 68, 70) }
        until("form") { !vm.state.value.save.running && server.requestCount == 3 && channel.text != null }

        val s = vm.state.value
        assertEquals("6000999988887777", s.number)
        assertEquals("4321", s.pin)
        assertEquals("EUR", s.currency)
        assertEquals("", s.amount)
        assertEquals("t${R.string.vouchers_pdf_incomplete}", channel.text)
        assertTrue(server.takeRequest().path.endsWith("/api/v2/vouchers/pdf"))
    }

    @Test
    fun `a non-PDF file does not go to the server`() {
        vm.shown(server).form.persist { "image/png" to byteArrayOf(1, 2, 3) }
        until("message") { channel.text != null && !vm.state.value.save.running }
        assertEquals("t${R.string.vouchers_only_pdf}", channel.text)
        assertEquals("only switch and list", 2, server.requestCount)
    }

    @Test
    fun `an aborted run cleans up and reloads`() {
        vm.shown(server, twoCards)
        until("list") { vm.state.value.vouchers.size == 2 }

        // The limit reports `abstand`: the ViewModel visibly waits.
        server.enqueue(response("""{"success":false,"code":"balance_interval","reason":"abstand","waitSeconds":30}""", 429))
        server.enqueue(response(twoCards))
        vm.balances.queryAll()
        until("waiting time") { (vm.state.value.balanceRun?.waitSeconds ?: 0) > 0 }
        assertEquals(2, vm.state.value.balanceRun?.total)

        vm.balances.cancelRun()
        until("neu geladen") { server.requestCount == 4 }
        assertNull(vm.state.value.balanceRun)
        assertNull(vm.state.value.balanceRunning)
        assertEquals("t${R.string.vouchers_balance_all_done}", channel.text)
    }

    @Test
    fun `a typed voucher is created, the form empties and the list is fetched again`() {
        vm.shown(server)
        server.enqueue(response("""{"success":true}"""))
        server.enqueue(response(NO_CARDS))
        vm.form.setField(number = "6000111122223333", pin = "", amount = "12,5", currency = "CHF")
        vm.form.persist(null)
        until("saved") { !vm.state.value.save.running && server.requestCount == 4 && channel.text != null }

        assertEquals("t${R.string.vouchers_saved}", channel.text)
        assertEquals("", vm.state.value.number)
        val create = server.takeRequest()
        assertEquals("POST", create.method)
        assertTrue(create.body.readUtf8().contains("12.5"))
    }

    @Test
    fun `a PDF with several cards reports how many were added and updated`() {
        vm.shown(server)
        server.enqueue(
            response(
                """{"success":true,"multiple":{"results":[],"added":2,"updated":1,"errors":0,"total":3}}"""
            )
        )
        server.enqueue(response(NO_CARDS))
        vm.form.persist { "application/pdf" to byteArrayOf(37, 80, 68, 70) }
        until("reported") { !vm.state.value.save.running && server.requestCount == 4 && channel.text != null }
        assertEquals("t${R.string.vouchers_import_done}", channel.text)
    }

    @Test
    fun `a refused save says why and keeps the form`() {
        vm.shown(server)
        server.enqueue(response("""{"success":false,"error":"kaputt"}""", 400))
        vm.form.setField(number = "6000111122223333", pin = "", amount = "10", currency = "CHF")
        vm.form.persist(null)
        until("refused") { !vm.state.value.save.running && server.requestCount == 3 && channel.text != null }
        assertTrue("not the success text: ${channel.text}", channel.text != "t${R.string.vouchers_saved}")
        assertEquals("6000111122223333", vm.state.value.number)
    }

    @Test
    fun `a refused card does not stop the pass, each refusal is said once`() {
        vm.shown(server, twoCards)
        until("list") { vm.state.value.vouchers.size == 2 }

        server.enqueue(response("""{"success":false,"error":"PIN falsch"}"""))
        server.enqueue(response("""{"success":false,"error":"kaputt"}""", 500))
        server.enqueue(response(twoCards))
        vm.balances.queryAll()
        clock.advanceUntilIdle()
        until("reloaded") { server.requestCount == 5 && vm.state.value.balanceRun == null }

        val shown = buildList {
            while (channel.text != null) {
                add(channel.text)
                channel.acknowledge()
            }
        }
        assertEquals(listOf("PIN falsch", "fehler", "t${R.string.vouchers_balance_all_done}"), shown)
        val paths = List(3) { server.takeRequest().path.orEmpty() }
        assertEquals("both cards asked: $paths", 2, paths.count { "/balance" in it })
    }

    // Counter-check (measured 02.11.2026): `|| d.reason == "account"` removed in the ViewModel
    // → red, the balance of voucher 2 was also queried (2 instead of 1).
    @Test
    fun `the account limit aborts the pass`() {
        vm.shown(server, twoCards)
        until("list") { vm.state.value.vouchers.size == 2 }

        server.enqueue(
            response(
                """{"success":false,"code":"too_many_requests","error":"Zu viele Abfragen","reason":"konto","waitSeconds":1800}""",
                429
            )
        )
        server.enqueue(response(twoCards))
        vm.balances.queryAll()
        // List, one query, then the reload in the finally — no second card.
        clock.advanceUntilIdle()
        until("neu geladen") { server.requestCount >= 4 }
        val paths = List(server.requestCount - 2) { server.takeRequest().path.orEmpty() }
        assertEquals("no second card after the account limit: $paths", 1, paths.count { "/balance" in it })
    }
}

/** What a recreated ViewModel finds after a process death: only the values saved in the handle. */
private fun SavedStateHandle.afterProcessDeath() = SavedStateHandle(keys().associateWith { get<Any?>(it) })
