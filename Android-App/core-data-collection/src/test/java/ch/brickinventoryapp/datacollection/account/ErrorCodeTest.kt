package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.data.api.ErrorBody
import ch.brickinventoryapp.resources.errorCodeText
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * The server's error code (`code` in the body) arrives in `Outcome.Failure.code`
 * and decides where branching goes by case.
 *
 * Counter-checks:
 *   A  in safeCall() `code = body.code` omitted → red “the server's code
 *      arrives in the error”
 *   (balance query and PDF import: VoucherRefusalsTest in core-data-collection)
 * Counter-checks:
 *   error-code-without-connection-text   `zu_viele_verbindungen` deleted from errorCodeText()
 *      → red “upload lock, connection limit and page limit …”
 * Not measurable: the isNull check in Fehlerrumpf.read(). The tests' org.json
 * returns "" for JSON null anyway, Android's returns "null".
 */
class ErrorCodeTest {

    private lateinit var server: MockWebServer
    private lateinit var cacheDir: File

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        cacheDir = File(System.getProperty("java.io.tmpdir"), "bim-code-${System.nanoTime()}").apply { mkdirs() }
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheDir.deleteRecursively()
    }

    private fun admin() = testAccountRepository(TestApi.forTarget(server))

    private fun error(r: Outcome<*>): Outcome.Failure {
        assert(r is Outcome.Failure) { "Expected an error, got: $r" }
        return r as Outcome.Failure
    }

    @Test
    fun `the server's code arrives in the error`() = runTest {
        server.enqueue(
            TestApi.response(
                """{"success":false,"error":"Aktuelles Passwort falsch","code":"current_password_wrong"}""",
                400
            )
        )
        val e = error(admin().getMe())
        assertEquals(ErrorCode.CURRENT_PASSWORD_WRONG, e.code)
        assertEquals("Aktuelles Passwort falsch", e.message)
        assertEquals(Outcome.Failure.Server(400, "Aktuelles Passwort falsch", ErrorCode.CURRENT_PASSWORD_WRONG), e)
    }

    @Test
    fun `a body without a usable code yields none`() = runTest {
        server.enqueue(MockResponse().setResponseCode(502).setBody("<html>Bad Gateway</html>"))
        val e = error(admin().getMe())
        assertNull(e.code)
        assertEquals("Without a sentence only the status remains", Outcome.Failure.Server(502), e)

        assertNull(ErrorBody.read("""{"success":false,"code":null,"error":""}""").code)
        assertNull(ErrorBody.read("""{"success":false,"code":null,"error":""}""").text)
        assertEquals(ErrorBody("Satz", "fall"), ErrorBody.read("""{"error":"Satz","code":"fall"}"""))
    }

    @Test
    fun `upload lock, connection limit and page limit each have their own sentence`() {
        val texts = listOf(ErrorCode.UPLOAD_RUNNING, ErrorCode.TOO_MANY_CONNECTIONS, ErrorCode.PDF_TOO_MANY_PAGES).map { errorCodeText(it) }
        assertTrue("each of these codes has a sentence of the app: $texts", texts.all { it != null })
        assertEquals("no two share a sentence", 3, texts.toSet().size)
        assertNull("otherwise the server's sentence applies", errorCodeText(ErrorCode.TOO_MANY_REQUESTS))
        assertNull(errorCodeText(null))
    }
}
