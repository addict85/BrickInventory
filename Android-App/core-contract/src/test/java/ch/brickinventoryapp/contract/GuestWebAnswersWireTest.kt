package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.testing.testGuestAcquisition
import ch.brickinventoryapp.contract.testing.testGuestAcquisitionsResponse
import ch.brickinventoryapp.contract.testing.testGuestCatalogFacts
import ch.brickinventoryapp.contract.testing.testGuestComponentResponse
import ch.brickinventoryapp.contract.testing.testGuestComponentResponseSetsEntry
import ch.brickinventoryapp.contract.testing.testGuestFinanceOverviewResponse
import ch.brickinventoryapp.contract.testing.testGuestManualMinifig
import ch.brickinventoryapp.contract.testing.testGuestManualMinifigsResponse
import ch.brickinventoryapp.contract.testing.testGuestManualPart
import ch.brickinventoryapp.contract.testing.testGuestManualPartsResponse
import ch.brickinventoryapp.contract.testing.testGuestMinifig
import ch.brickinventoryapp.contract.testing.testGuestMinifigStatsResponse
import ch.brickinventoryapp.contract.testing.testGuestMinifigsResponse
import ch.brickinventoryapp.contract.testing.testGuestPart
import ch.brickinventoryapp.contract.testing.testGuestPartCategoriesResponse
import ch.brickinventoryapp.contract.testing.testGuestPartCategoriesResponseCategoriesEntry
import ch.brickinventoryapp.contract.testing.testGuestPartColorsResponse
import ch.brickinventoryapp.contract.testing.testGuestPartColorsResponseColorsEntry
import ch.brickinventoryapp.contract.testing.testGuestPartsResponse
import ch.brickinventoryapp.contract.testing.testGuestPartsStatsResponse
import ch.brickinventoryapp.contract.testing.testGuestSet
import ch.brickinventoryapp.contract.testing.testGuestSetsResponse
import ch.brickinventoryapp.contract.testing.testGuestStatsResponse
import ch.brickinventoryapp.contract.testing.testGuestValuationAcquisition
import ch.brickinventoryapp.contract.testing.testGuestValuationMinifig
import ch.brickinventoryapp.contract.testing.testGuestValuationMinifigsResponse
import ch.brickinventoryapp.contract.testing.testGuestValuationPart
import ch.brickinventoryapp.contract.testing.testGuestValuationPartsResponse
import ch.brickinventoryapp.contract.testing.testGuestValuationSet
import ch.brickinventoryapp.contract.testing.testGuestValuationSetsResponse
import ch.brickinventoryapp.contract.testing.testGuestWanted
import ch.brickinventoryapp.contract.testing.testGuestWantedDetailResponse
import ch.brickinventoryapp.contract.testing.testGuestWantedResponse
import ch.brickinventoryapp.model.json.BrickJson
import kotlinx.serialization.KSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The guest answers in the owner's shape that the web page reads (src/contract/shares.ts) read back unchanged
 * in the app, and the answers of an older server, without the fields added for the web page, still read:
 * the app talks to installations of every version.
 *
 * Counter-check (15.12.2026, ContractShares.kt by hand, then regenerated):
 *   A  GuestSet.imageUrl without its default → red „an older server's sets still read …“
 */
class GuestWebAnswersWireTest {

    private fun <T> roundTrip(serializer: KSerializer<T>, value: T) =
        assertEquals(value, BrickJson.decodeFromString(serializer, BrickJson.encodeToString(serializer, value)))

    @Test
    fun `the lists and counters of the guest's views read back unchanged`() {
        roundTrip(
            GuestSetsResponse.serializer(),
            testGuestSetsResponse(total = 1, sets = listOf(testGuestSet(setNumber = "1-1"))),
        )
        roundTrip(GuestStatsResponse.serializer(), testGuestStatsResponse())
        roundTrip(
            GuestAcquisitionsResponse.serializer(),
            testGuestAcquisitionsResponse(acquisitions = listOf(testGuestAcquisition())),
        )
        roundTrip(
            GuestPartsResponse.serializer(),
            testGuestPartsResponse(parts = listOf(testGuestPart(partNumber = "3001"))),
        )
        roundTrip(GuestPartsStatsResponse.serializer(), testGuestPartsStatsResponse())
        roundTrip(
            GuestPartColorsResponse.serializer(),
            testGuestPartColorsResponse(colors = listOf(testGuestPartColorsResponseColorsEntry())),
        )
        roundTrip(
            GuestPartCategoriesResponse.serializer(),
            testGuestPartCategoriesResponse(categories = listOf(testGuestPartCategoriesResponseCategoriesEntry())),
        )
        roundTrip(
            GuestManualPartsResponse.serializer(),
            testGuestManualPartsResponse(parts = listOf(testGuestManualPart())),
        )
        roundTrip(
            GuestMinifigsResponse.serializer(),
            testGuestMinifigsResponse(figs = listOf(testGuestMinifig())),
        )
        roundTrip(GuestMinifigStatsResponse.serializer(), testGuestMinifigStatsResponse())
        roundTrip(
            GuestManualMinifigsResponse.serializer(),
            testGuestManualMinifigsResponse(figs = listOf(testGuestManualMinifig())),
        )
        roundTrip(
            GuestWantedResponse.serializer(),
            testGuestWantedResponse(items = listOf(testGuestWanted())),
        )
    }

    @Test
    fun `the details and the finances read back unchanged`() {
        roundTrip(
            GuestComponentResponse.serializer(),
            testGuestComponentResponse(sets = listOf(testGuestComponentResponseSetsEntry(setNumber = "1-1"))),
        )
        roundTrip(
            GuestWantedDetailResponse.serializer(),
            testGuestWantedDetailResponse(items = listOf(testGuestWanted()), catalog = testGuestCatalogFacts()),
        )
        roundTrip(
            GuestValuationSetsResponse.serializer(),
            testGuestValuationSetsResponse(
                sets = listOf(testGuestValuationSet(acquisitions = listOf(testGuestValuationAcquisition()))),
            ),
        )
        roundTrip(
            GuestValuationPartsResponse.serializer(),
            testGuestValuationPartsResponse(parts = listOf(testGuestValuationPart())),
        )
        roundTrip(
            GuestValuationMinifigsResponse.serializer(),
            testGuestValuationMinifigsResponse(figs = listOf(testGuestValuationMinifig())),
        )
        roundTrip(GuestFinanceOverviewResponse.serializer(), testGuestFinanceOverviewResponse())
    }

    @Test
    fun `an older server's sets still read, without the web page's fields`() {
        val older = """{"success":true,"total":1,"currency":"CHF","themes":[],"sets":[{"set_number":"75001-1",
            "name":"Set","year":2020,"theme":"Probe","pieces":50,"minifigs":0,"quantity":1,"condition":"N",
            "conditions":["N"],"market_price":null,"purchase_price":null,"pnl_percent":null,"image":null}]}"""
        val set = BrickJson.decodeFromString(GuestSetsResponse.serializer(), older).sets.single()
        assertEquals("75001-1", set.setNumber)
        assertNull(set.imageUrl)
        assertEquals(emptyList<Instruction>(), set.instructions)
    }
}
