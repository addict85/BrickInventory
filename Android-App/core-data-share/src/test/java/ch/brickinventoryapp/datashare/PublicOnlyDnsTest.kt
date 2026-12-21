package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.dataremote.testing.ShareTls
import ch.brickinventoryapp.model.json.BrickJson
import okhttp3.Dns
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import java.net.InetAddress
import java.net.UnknownHostException

/**
 * A share link names its host; without the link's own root (`fp`) the guest client must not follow a public-looking
 * name to a private address (router, this device). With `fp` the guest typed in that root, so a local server is meant.
 *
 * Counter-checks (18.12.2026, not yet run):
 *   A  ShareClients.server() with `.dns(dns)` for every link → red „a public name that resolves privately …“
 *   B  PublicOnlyDns checking only the first address → red there too (the private one is second)
 *   C  PublicOnlyDns without the `!isLocalAddress(hostname)` exception → red „a local name stays …“
 */
class PublicOnlyDnsTest {

    private val answers = mapOf(
        "nas.example" to listOf("93.184.216.34", "192.168.1.20"),
        "meta.example" to listOf("169.254.169.254"),
        "v6.example" to listOf("fd12:3456::1"),
        "brick.example" to listOf("93.184.216.34", "2606:2800:220:1::1"),
        "localhost" to listOf("127.0.0.1"),
    )
    private val dns = Dns { host -> answers.getValue(host).map(InetAddress::getByName) }
    private val clients = ShareClients({ ShareTls.trusting(ShareTls.CADDY_ROOT) }, BrickJson, dns)
    private val fp = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXowMTIzNDU="

    private fun lookup(host: String, fingerprint: String?) = clients.server(host, fingerprint).http.dns.lookup(host)

    @Test
    fun `a public name that resolves privately opens nothing without the link's root`() {
        for (host in listOf("nas.example", "meta.example", "v6.example")) {
            try {
                lookup(host, null)
                fail("$host resolved without fp")
            } catch (_: UnknownHostException) {
                // expected: the request never connects
            }
            assertEquals("with fp the guest named that root: $host", answers.getValue(host).size, lookup(host, fp).size)
        }
    }

    @Test
    fun `a public answer and a local name stay as they are`() {
        assertEquals(2, lookup("brick.example", null).size)
        assertEquals(listOf(InetAddress.getByName("127.0.0.1")), lookup("localhost", null))
    }
}
