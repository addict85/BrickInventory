package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.util.PlaintextRejected
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Response
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

/**
 * How a Retrofit response becomes an Outcome (safeCall), without a server: every repository, the outbox and the
 * shares read their answers through it. pitest mutates safeCall (core-data-remote/build.gradle.kts); this test is
 * what kills the mutants.
 *
 * Counter-checks (21.12.2026, each alone, seen red):
 *   A  safeCall catching PlaintextRejected only after IOException → red „plaintext is refused for good“ (Network);
 *   B  the 401 branch answering Server instead of Rejected → red „statuses carry the server's sentence and code“.
 */
class SafeCallTest {

    private val json = "application/json".toMediaType()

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
}
