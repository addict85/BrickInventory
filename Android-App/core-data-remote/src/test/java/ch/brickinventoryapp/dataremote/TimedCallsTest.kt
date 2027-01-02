package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.client.TimedCalls
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.ResponseBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Streaming
import java.time.Duration

/**
 * A server that takes the connection and then keeps silent ends a call within its limit, as a timeout; a file may
 * take longer.
 *
 * Counter-checks as patches:
 *   A  TimedCalls.newCall() always with the client without a limit → red “a silent server ends …” (no answer in time)
 *   B  carriesFile() always false → red “a file has no limit …” (Timeout instead of still loading)
 */
class TimedCallsTest {

    interface Api {
        @GET("list")
        suspend fun list(): Response<ResponseBody>

        @POST("write")
        suspend fun write(): Response<ResponseBody>

        @Streaming
        @GET("file")
        suspend fun file(): Response<ResponseBody>
    }

    private val server = MockWebServer().apply {
        start()
        repeat(3) { enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)) }
    }
    private val api = Retrofit.Builder()
        .baseUrl(server.url("/"))
        .callFactory(TimedCalls(OkHttpClient(), readLimit = Duration.ofMillis(200), writeLimit = Duration.ofMillis(400)))
        .build()
        .create(Api::class.java)

    @After fun tearDown() { runCatching { server.shutdown() } }

    /** Null if the call still waits after two seconds. */
    private fun within2Seconds(call: suspend Api.() -> Response<ResponseBody>): Outcome<Unit>? = runBlocking {
        withTimeoutOrNull(2_000) {
            when (val r = safeCall { api.call() }) {
                is Outcome.Failure -> r
                is Outcome.Success -> Outcome.Success(Unit)
            }
        }
    }

    @Test
    fun `a silent server ends a read and a write within their limits`() {
        assertEquals(Outcome.Failure.Timeout, within2Seconds { list() })
        assertEquals(Outcome.Failure.Timeout, within2Seconds { write() })
    }

    @Test
    fun `a file has no limit of its own`() = assertNull(within2Seconds { file() })
}
