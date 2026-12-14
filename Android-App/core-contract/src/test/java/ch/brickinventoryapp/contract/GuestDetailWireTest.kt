package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.testing.testGuestComponentResponse
import ch.brickinventoryapp.contract.testing.testGuestPriceHistoryResponse
import ch.brickinventoryapp.contract.testing.testGuestSetResponse
import ch.brickinventoryapp.contract.testing.testGuestWantedResponse
import ch.brickinventoryapp.model.json.BrickJson
import kotlinx.serialization.KSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The guest's detail answers (set, price history, part or minifig, wishlist) keep the server's field names and
 * read back unchanged, so the app can show the same detail pages as the guest page in the browser.
 *
 * Counter-check (14.12.2026, ContractShares.kt by hand, then restored):
 *   A  GuestPriceHistoryResponse without @SerialName("by_condition") → red „the price history names …“
 */
class GuestDetailWireTest {

    private fun <T> wire(serializer: KSerializer<T>, value: T): String {
        val text = BrickJson.encodeToString(serializer, value)
        assertEquals(value, BrickJson.decodeFromString(serializer, text))
        return text
    }

    @Test
    fun `the price history names its conditions and chart as the server does`() {
        val text = wire(GuestPriceHistoryResponse.serializer(), testGuestPriceHistoryResponse())
        listOf("\"history_new\"", "\"history_used\"", "\"by_condition\"", "\"chart\"").forEach {
            assertTrue("$it in $text", it in text)
        }
    }

    @Test
    fun `a part's detail names colour and the sets it is used in`() {
        val text = wire(GuestComponentResponse.serializer(), testGuestComponentResponse())
        listOf("\"color_hex\"", "\"category_name\"", "\"sets\"").forEach { assertTrue("$it in $text", it in text) }
    }

    @Test
    fun `a set's detail and the wishlist read back unchanged`() {
        assertTrue("\"conditions\"" in wire(GuestSetResponse.serializer(), testGuestSetResponse()))
        assertTrue("\"items\"" in wire(GuestWantedResponse.serializer(), testGuestWantedResponse()))
    }
}
