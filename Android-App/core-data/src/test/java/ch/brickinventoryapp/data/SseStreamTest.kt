package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.stream.CsvImportSseClient
import ch.brickinventoryapp.data.stream.SseEvent
import ch.brickinventoryapp.data.stream.sseStream
import ch.brickinventoryapp.dataremote.testing.TestApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.Socket
import java.net.SocketAddress
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory

/**
 * The shared SSE building block (sseStream) against a real test server, and the
 * CSV client on top of it: an unreadable event must not disappear, otherwise the
 * caller waits for a completion event that never comes.
 *
 * Counter-checks (measured red as patches):
 *   sse-unreadable-swallowed  onEvent silently ignores an unreadable payload again (no
 *                             trySend/close) → red “an unreadable event ends the
 *                             stream visibly” (the third event arrives) and “the
 *                             CSV client reports …” (reason is „stream closed by server“)
 *   onFailure without the catch for IllegalStateException around peekBody → red
 *     “a stream that breaks off after opening …”: OkHttp hands over the stripped body, reading it throws
 *     IllegalStateException on its dispatcher thread (the app's crash) and the flow never ends
 * Counter-checks as patches:
 *   A  neverArrived without the timeout before sending → red “a connect timeout …”
 *   B  every timeout counted as never arrived → red “a server that takes the request …” (the set would be created twice)
 */
class SseStreamTest {

    private val server = MockWebServer().apply { start() }
    private val client = OkHttpClient()
    private val json = Json { ignoreUnknownKeys = true }

    @After
    fun tearDown() { server.shutdown() }

    private fun response(body: String, code: Int = 200) = MockResponse().setResponseCode(code)
        .setHeader("Content-Type", "text/event-stream").setBody(body)

    private fun request() = Request.Builder().url(server.url("/strom")).build()

    private fun status(payload: String) =
        json.parseToJsonElement(payload).jsonObject["status"]!!.jsonPrimitive.content

    private fun <T> collect(flow: Flow<T>): List<T> =
        runBlocking { withTimeout(5_000) { flow.toList() } }

    @Test
    fun `readable events come in order, the closed stream ends as Ended`() {
        server.enqueue(response("data: {\"status\":\"running\"}\n\ndata: {\"status\":\"done\"}\n\n"))

        val events = collect(sseStream(client, request()) { status(it) })

        assertEquals(
            listOf<SseEvent<String>>(SseEvent.Data("running"), SseEvent.Data("done"), SseEvent.Ended),
            events,
        )
    }

    @Test
    fun `an unreadable event ends the stream visibly`() {
        // The second event is no JSON; the third must no longer arrive.
        server.enqueue(
            response(
                "data: {\"status\":\"running\"}\n\ndata: das ist kein json\n\ndata: {\"status\":\"done\"}\n\n"
            )
        )

        val events = collect(sseStream(client, request()) { status(it) })

        assertEquals(SseEvent.Data("running"), events[0])
        assertTrue("expected Unreadable, was ${events[1]}", events[1] is SseEvent.Unreadable)
        assertEquals("after the unreadable nothing more comes", 2, events.size)
    }

    @Test
    fun `an error response delivers code and body before the response is closed`() {
        server.enqueue(response("{\"error\":\"zu viele\",\"code\":\"too_many_connections\"}", code = 429))

        val events = collect(sseStream(client, request()) { status(it) })

        val error = events.single() as SseEvent.StreamFailed
        assertEquals(429, error.code)
        assertTrue("Body missing: ${error.body}", error.body!!.contains("too_many_connections"))
    }

    @Test
    fun `a stream that breaks off after opening ends as StreamFailed without a crash`() {
        // Content-Length promises more than arrives: the read fails after onOpen, with the stripped response.
        server.enqueue(
            response("data: {\"status\":\"running\"}\n\n" + ": padding\n".repeat(200))
                .setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
        )
        val uncaught = mutableListOf<Throwable>()
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { _, e -> synchronized(uncaught) { uncaught += e } }
        val events = try {
            runCatching { collect(sseStream(client, request()) { status(it) }) }
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(before)
        }

        assertEquals("no exception on OkHttp's thread", emptyList<Throwable>(), uncaught)
        val failed = events.getOrThrow().last() as SseEvent.StreamFailed
        assertEquals("a stream that breaks off after opening keeps its status", 200, failed.code)
        assertEquals(null, failed.body)
    }

    /** A home server that is switched off, or away from home without the VPN: nobody refuses the connection. */
    @Test
    fun `a connect timeout counts as no connection`() {
        val silent = object : SocketFactory() {
            private fun socket() = object : Socket() {
                override fun connect(endpoint: SocketAddress?, timeout: Int) = throw SocketTimeoutException("connect timed out")
            }
            override fun createSocket(): Socket = socket()
            override fun createSocket(host: String?, port: Int): Socket = socket()
            override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket = socket()
            override fun createSocket(host: InetAddress?, port: Int): Socket = socket()
            override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket = socket()
        }
        val events = collect(sseStream(OkHttpClient.Builder().socketFactory(silent).build(), request()) { status(it) })

        assertTrue("${events.single()}", (events.single() as SseEvent.StreamFailed).noConnection)
    }

    /** Sent, so the server may have begun: sending it again on our own could create twice. */
    @Test
    fun `a server that takes the request and keeps silent ends the stream, not as no connection`() {
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
        val impatient = client.newBuilder().callTimeout(300, TimeUnit.MILLISECONDS).build()

        val failed = collect(sseStream(impatient, request()) { status(it) }).single() as SseEvent.StreamFailed

        assertFalse("$failed", failed.noConnection)
    }

    @Test
    fun `an open stream outlives the limit for opening it`() {
        server.enqueue(
            response("data: {\"status\":\"running\"}\n\n" + "data: {\"status\":\"done\"}\n\n").setBodyDelay(900, TimeUnit.MILLISECONDS)
        )
        val impatient = client.newBuilder().callTimeout(500, TimeUnit.MILLISECONDS).build()

        val events = collect(sseStream(impatient, request()) { status(it) })

        assertEquals(listOf<SseEvent<String>>(SseEvent.Data("running"), SseEvent.Data("done"), SseEvent.Ended), events)
    }

    @Test
    fun `the CSV client reports an unreadable event as Failed`() {
        server.enqueue(
            response(
                "data: {\"success\":true,\"status\":\"running\",\"total\":3,\"done\":1,\"error\":null}\n\ndata: [kaputt\n\n"
            )
        )
        val events = collect(CsvImportSseClient(TestApi.redirected(server), json).stream())

        assertEquals(1, (events[0] as CsvImportSseClient.Event.Status).status.done)
        val error = events[1] as CsvImportSseClient.Event.Failed
        // The server's end would be „stream closed by server“; here it must be the payload.
        assertTrue("wrong reason: ${error.technical}", error.technical!!.startsWith("unreadable event"))
        assertEquals(2, events.size)
    }
}
