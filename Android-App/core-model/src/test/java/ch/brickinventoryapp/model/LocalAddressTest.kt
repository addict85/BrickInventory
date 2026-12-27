package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.address.BrickLinkUrls
import ch.brickinventoryapp.model.address.isLocalAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Which hosts count as this device or a private network (a link must not aim the app there unnoticed), and the
 * BrickLink addresses built without android.net.Uri.
 *
 * Counter-checks (each alone, seen red):
 *   isSiteLocalAddress dropped → red “private networks and the device are local” (10.0.0.8, 192.168.1.20)
 *   uniqueLocal without the mask (`address[0].toInt() == ULA_PREFIX`) → red “private networks …” (fd00::1)
 *   ipv4() without the `octets[0] == 0` branch → red “private networks …” (0.1.2.3)
 *   OCTET_MAX check removed → red “a public name or an impossible address is not local”
 *     (266.0.0.1 wraps to 10.0.0.1)
 *   A  shared() without the mask (only 100.64.x.x) → red “private networks …” (100.127.255.254)
 *   paramFor without "MINIFIG" → red “BrickLink links …” (S= instead of M=)
 */
class LocalAddressTest {

    @Test
    fun `private networks and the device are local`() {
        for (host in listOf(
            "localhost", "LOCALHOST:8443", "nas.localhost", "127.0.0.1", "127.8.9.1:3000", "10.0.0.8", "172.16.4.2",
            "192.168.1.20:443", "169.254.10.1", "0.1.2.3", "100.64.0.1", "100.127.255.254:443",
            "[::ffff:100.64.0.1]", "[::1]", "[::1]:8443", "::1", "[fe80::1]", "fd00::1", "[fc12::5]:80",
        )) {
            assertTrue(host, isLocalAddress(host))
        }
    }

    @Test
    fun `a public name or an impossible address is not local`() {
        for (host in listOf(
            "brick.example.org", "brick.example.org:8443", "8.8.8.8", "172.32.0.1", "100.63.0.1", "100.128.0.1", "[2001:db8::1]", "266.0.0.1",
            "01.2.3.4", "localhost.example.org", "",
        )) {
            assertFalse(host, isLocalAddress(host))
        }
    }

    @Test
    fun `BrickLink links name the item's type and escape its number`() {
        assertEquals(
            "https://www.bricklink.com/v2/catalog/catalogitem.page?M=sw0001a#T=M&O={%22iconly%22:0}",
            BrickLinkUrls.forSale("sw0001a", "minifig"),
        )
        assertEquals(
            "https://www.bricklink.com/v2/catalog/catalogitem.page?S=10305-1#T=S&O={%22iconly%22:0}",
            BrickLinkUrls.setForSale("10305-1"),
        )
        assertEquals("https://www.bricklink.com/v2/search.page?q=71021", BrickLinkUrls.searchFor("71021-1"))
        assertEquals("https://www.bricklink.com/v2/search.page?q=a+b%26c", BrickLinkUrls.searchFor("a b&c"))
    }
}
