package ch.brickinventoryapp.parts

import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.model.util.resolveThumbUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * All images run via the server — never directly from the device to the CDN, which detected
 * and blocked the device. Which address each tile and row asks for runs in the areas'
 * ImagesViaServerTest, SetDetailImageTest and CatalogLocalImagesTest; here the rule itself.
 *
 * Counter-check: in resolveImageUrl the full resolution without the proxy (`imageUrl`
 * directly) → red “resolveImageUrl helper exists …”.
 */
class NoDirectCdnAccessTest {

    @Test
    fun `resolveImageUrl helper exists and covers both cases`() {
        // External addresses run via the server proxy, locally stored images
        // come directly from one's own server and take priority.
        val cdn = "https://cdn.rebrickable.com/media/sets/75192-1.jpg"
        for (address in listOf(resolveThumbUrl("http://nas", null, cdn), resolveFullUrl("http://nas", null, cdn))) {
            assertTrue(address, address!!.startsWith("http://nas/api/v2/img-proxy?url="))
        }
        assertEquals("http://nas/images/sets/75192-1.jpg", resolveThumbUrl("http://nas", "/images/sets/75192-1.jpg", cdn))
        assertEquals("http://nas/images/sets/75192-1.jpg", resolveFullUrl("http://nas", "/images/sets/75192-1.jpg", cdn))
    }
}
