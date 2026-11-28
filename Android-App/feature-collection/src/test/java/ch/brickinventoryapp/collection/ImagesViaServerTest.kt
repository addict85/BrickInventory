package ch.brickinventoryapp.collection

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.SetCard
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.ui.testing.ImageRequests
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A set the server has not stored yet loads its image through the server's proxy, never straight
 * from the CDN: the device talking to the CDN itself was what Cloudflare blocked.
 *
 * Counter-check (counter-checks/gallery-tile-straight-to-cdn.patch): SetCard passes set.imageUrl
 * to the image unresolved → red “a gallery tile without a stored image asks the server's proxy”.
 */
@RunWith(RobolectricTestRunner::class)
class ImagesViaServerTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `a gallery tile without a stored image asks the server's proxy`() {
        val images = ImageRequests(ApplicationProvider.getApplicationContext())
        val set = SetView(setNumber = "75192-1", name = "Millennium Falcon", imageUrl = CDN)
        compose.setContent { BrickInventoryManagerTheme { SetCard(set, SERVER, images.loader, onClick = {}) } }
        compose.waitForIdle()
        assertTrue("no image requested", images.addresses.isNotEmpty())
        assertEquals("straight to the CDN: ${images.addresses}", emptyList<String>(),
            images.addresses.filterNot { it.startsWith("$SERVER/api/v1/img-proxy?url=") })
    }

    private companion object {
        const val SERVER = "http://nas:3000"
        const val CDN = "https://cdn.rebrickable.com/media/sets/75192-1.jpg"
    }
}
