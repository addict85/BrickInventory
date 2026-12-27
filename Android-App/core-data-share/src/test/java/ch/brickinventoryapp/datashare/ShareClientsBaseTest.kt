package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.dataremote.testing.ShareTls
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.network.util.GuestProof
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The share clients derive from one share base: every host shares one pool and one dispatcher, none carries the
 * account base's interceptors, each keeps its own trust, and only the last MAX_SERVERS clients stay held.
 *
 * Counter-checks (not measured):
 *   A  server() with `OkHttpClient.Builder()` per host again → red „every share host shares …“ (own pool)
 *   B  shareBase without `interceptors().clear()` → red „… nothing of the account path“ (the marker interceptor)
 *   C  build() taking the share base's socket factory instead of its own per host → red „each host keeps …“
 *   D  removeEldestEntry() answering false (unbounded map) → red „only the last … stay held“ (the first host's
 *      client is still the same instance)
 *
 * Counter-checks:
 *   E  removeEldestEntry() at `size >= MAX_SERVERS` → red „only the last …“ (the MAX_SERVERS-th host evicts the first)
 *   F  shareBase without `networkInterceptors().clear()` → red „… nothing of the account path“
 *   G  build() giving the pinned host the public-only DNS → red „each host keeps its own trust“
 */
class ShareClientsBaseTest {

    private val accountMarker = Interceptor { it.proceed(it.request()) }
    private val networkMarker = Interceptor { it.proceed(it.request()) }
    private val account = OkHttpClient.Builder().addInterceptor(accountMarker).addNetworkInterceptor(networkMarker).build()
    private val clients = ShareClients({ ShareTls.trusting(ShareTls.CADDY_ROOT) }, BrickJson, base = { account })
    private val fp = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXowMTIzNDU="

    @Test
    fun `every share host shares one pool and one dispatcher, and carries nothing of the account path`() {
        val first = clients.server("brick.example", null).http
        val second = clients.server("nas.example:8443", fp).http
        assertSame("pool per host", first.connectionPool, second.connectionPool)
        assertSame("dispatcher per host", first.dispatcher, second.dispatcher)
        assertNotSame("a server switch cancels the account's dispatcher", account.dispatcher, first.dispatcher)
        for (c in listOf(first, second)) {
            assertFalse("the account's interceptor on a share client", accountMarker in c.interceptors)
            assertFalse("the account's network interceptor on a share client", networkMarker in c.networkInterceptors)
            assertTrue("no guest proof", c.interceptors.any { it is GuestProof })
            assertFalse("a share client follows redirects", c.followRedirects)
        }
    }

    @Test
    fun `each host keeps its own trust`() {
        val pinned = clients.server("nas.example:8443", fp).http
        val open = clients.server("brick.example", null).http
        assertNotSame("one TLS context for a pinned and an unpinned host", pinned.sslSocketFactory, open.sslSocketFactory)
        assertNotSame("one trust manager for a pinned and an unpinned host", pinned.x509TrustManager, open.x509TrustManager)
        assertTrue("an unpinned host may resolve to a private address", open.dns is PublicOnlyDns)
        assertFalse("the pinned host's own root vouches for a local address", pinned.dns is PublicOnlyDns)
    }

    @Test
    fun `only the last MAX_SERVERS clients stay held`() {
        val first = clients.server("host-0.example", null)
        (1 until ShareClients.MAX_SERVERS).forEach { clients.server("host-$it.example", null) }
        assertSame("MAX_SERVERS hosts are all held", first, clients.server("host-0.example", null))
        val recent = (1..ShareClients.MAX_SERVERS).map { clients.server("host-$it.example", null) }
        assertSame("the most recent host lost its client", recent.last(), clients.server("host-${ShareClients.MAX_SERVERS}.example", null))
        assertNotSame("the least recently used host is still held", first, clients.server("host-0.example", null))
    }
}
