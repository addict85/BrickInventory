package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.client.dropConnections
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import javax.net.SocketFactory

/**
 * Dropping the pooled connections after a change of trust closes their sockets off the calling
 * thread (on Android the main thread: closing TLS writes close_notify), yet the pool is empty when
 * the call returns, so the next request opens a new connection.
 *
 * Counter-check:
 *   evict-on-caller   dropConnections() calls `pools.forEach { it.evictAll() }` directly
 *      → red “the socket is not closed on the calling thread”
 */
class DropConnectionsTest {
    private val server = MockWebServer().apply { start() }
    private val closedOn = CopyOnWriteArrayList<Thread>()

    @After
    fun stop() = server.close()

    @Test
    fun `the socket is not closed on the calling thread and the pool is empty afterwards`() {
        val client = OkHttpClient.Builder().socketFactory(RecordingFactory(closedOn)).build()
        server.enqueue(MockResponse().setBody("ok"))
        client.newCall(Request.Builder().url(server.url("/")).build()).execute().use { it.body.string() }
        assertEquals("one idle connection in the pool", 1, client.connectionPool.connectionCount())

        dropConnections(client.connectionPool)

        assertEquals("the pool is empty", 0, client.connectionPool.connectionCount())
        // OkHttp may close the same plain socket twice (socket and raw socket); every close counts.
        assertTrue("the socket was closed", closedOn.isNotEmpty())
        assertTrue("the socket is not closed on the calling thread", closedOn.none { it === Thread.currentThread() })
    }

    private class RecordingFactory(private val closedOn: MutableList<Thread>) : SocketFactory() {
        override fun createSocket(): Socket = object : Socket() {
            override fun close() {
                closedOn += Thread.currentThread()
                super.close()
            }
        }

        override fun createSocket(host: String, port: Int): Socket = unused()

        override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket = unused()

        override fun createSocket(host: InetAddress, port: Int): Socket = unused()

        override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket = unused()

        private fun unused(): Nothing = throw UnsupportedOperationException("OkHttp connects an unconnected socket")
    }
}
