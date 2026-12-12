package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.util.IMG_PROXY
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.model.util.resolveFullUrlViaProxy
import ch.brickinventoryapp.model.util.resolveThumbUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Server address with a trailing slash: the helpers cut it off. */
private const val SERVER = "http://nas:3000/"

/**
 * Image addresses as the web app builds them (`public/js/images.js`): the server's stored path wins and is
 * taken as given, since only the server knows whether a preview exists; everything else goes through the
 * server's image proxy, preview with `&thumb=1`, so no device talks to the CDN itself (Cloudflare's bot
 * detection). The full resolution drops an existing `_thumb`, or detail and zoom showed the tile's preview.
 *
 * Counter-checks (moved from the app's ThumbFallbackTest; seen red again here):
 *   A  the `_thumb` removal in resolveImageUrl omitted → red “the full resolution drops …” and
 *      “preview and full resolution differ …”
 *   B  `&thumb=1` omitted for the thumbnail → red “the preview goes through the proxy with thumb=1”
 */
class ImageAddressesTest {

    @Test
    fun `the stored path is taken as given for the preview`() {
        assertEquals(
            "http://nas:3000/images/sets/10283-1.jpg",
            resolveThumbUrl(SERVER, "/images/sets/10283-1.jpg", "https://cdn.rebrickable.com/x.jpg")
        )
        assertEquals(
            "http://nas:3000/images/sets/10283-1_thumb.jpg",
            resolveThumbUrl(SERVER, "/images/sets/10283-1_thumb.jpg", null)
        )
    }

    @Test
    fun `the preview goes through the proxy with thumb=1`() {
        assertEquals(
            "http://nas:3000$IMG_PROXY?url=https%3A%2F%2Fcdn.rebrickable.com%2Fx.jpg&thumb=1",
            resolveThumbUrl(SERVER, null, "https://cdn.rebrickable.com/x.jpg")
        )
    }

    @Test
    fun `the full resolution goes through the proxy too, a server path needs none`() {
        assertEquals(
            "http://nas:3000$IMG_PROXY?url=https%3A%2F%2Fcdn.rebrickable.com%2Fsets%2F1+2.jpg",
            resolveFullUrl(SERVER, null, "https://cdn.rebrickable.com/sets/1 2.jpg")
        )
        assertEquals(
            "http://nas:3000$IMG_PROXY?url=https%3A%2F%2Fcdn.rebrickable.com%2Fp.png",
            resolveFullUrlViaProxy(SERVER, null, "https://cdn.rebrickable.com/p.png")
        )
        assertEquals("http://nas:3000/media/a.jpg", resolveFullUrl(SERVER, null, "/media/a.jpg"))
        assertNull(resolveFullUrl(SERVER, null, null))
    }

    @Test
    fun `the full resolution drops an existing _thumb suffix`() {
        assertEquals("http://nas:3000/images/sets/10283-1.jpg", resolveFullUrl(SERVER, "/images/sets/10283-1_thumb.jpg", null))
        assertEquals(
            "the query stays",
            "http://nas:3000/images/p/3001.png?v=2",
            resolveFullUrl(SERVER, "/images/p/3001_thumb.png?v=2", null)
        )
        assertEquals(
            "only the suffix before the extension",
            "http://nas:3000/images/x_thumbnail.jpg",
            resolveFullUrl(SERVER, "/images/x_thumbnail.jpg", null)
        )
        assertEquals(
            "http://nas:3000/images/minifigs/sw0001.jpg",
            resolveFullUrlViaProxy(SERVER, "/images/minifigs/sw0001_thumb.jpg", null)
        )
    }

    @Test
    fun `preview and full resolution differ for a preview path`() {
        val path = "/images/sets/10283-1_thumb.jpg"
        assertNotEquals(resolveThumbUrl(SERVER, path, null), resolveFullUrl(SERVER, path, null))
    }
}
