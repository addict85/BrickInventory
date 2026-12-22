package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.mapping.asData
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testAcquisition
import ch.brickinventoryapp.contract.testing.testComponentHeader
import ch.brickinventoryapp.contract.testing.testCsvImportStatus
import ch.brickinventoryapp.contract.testing.testHouseholdStatusResponse
import ch.brickinventoryapp.contract.testing.testJobStatus
import ch.brickinventoryapp.contract.testing.testMinifig
import ch.brickinventoryapp.contract.testing.testOverviewChange
import ch.brickinventoryapp.contract.testing.testOverviewChart
import ch.brickinventoryapp.contract.testing.testOverviewChartPoint
import ch.brickinventoryapp.contract.testing.testOverviewXTick
import ch.brickinventoryapp.contract.testing.testPriceAlert
import ch.brickinventoryapp.contract.testing.testProfile
import ch.brickinventoryapp.contract.testing.testStartupStatus
import ch.brickinventoryapp.contract.testing.testTextPart
import ch.brickinventoryapp.contract.testing.testUsingSet
import ch.brickinventoryapp.contract.testing.testUsingSetsResponse
import ch.brickinventoryapp.contract.testing.testVoucher
import ch.brickinventoryapp.model.domain.AccountView
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.RunStatus
import ch.brickinventoryapp.model.domain.TextPartView
import ch.brickinventoryapp.model.domain.WITHOUT_COLOR
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The mappings of server models to domain types (model.domain): what the
 * UI gets is already prepared — shares computed, direction as a
 * boolean, the CSV kind there and back without loss.
 *
 * Counter-checks:
 *   A  in StartStateView.share the check `total > 0` removed → red
 *      “without a total there is none” (Infinity instead of null)
 *   B  in SingleMappings `CsvImportKind.PARTS -> CsvKind.PARTS` → `CsvKind.SETS` → red “every CSV kind arrives
 *      unchanged”
 *   C  the price alert's direction BELOW mapped as ABOVE → red
 *   D  main classes as a jar instead of a folder (as under Gradle): the old search via
 *      the class folder → red „URI is not hierarchical“; with the list green
 *   E  "PartsMappings" deleted from SampleFiller.MAPPING_FILES → red
 *      “every file with mappings is in the list“ and „Only … mappings found“
 *   F  in Profile.asView `emailConfirmed = emailVerified` → `= !emailVerified`
 *      → red “profile, household and CSV state …”; parent accounts from `parents` → red „ohne parents gilt linked_to“
 *   G  patch money-rounded-to-rappen: asMoney() rounds to centimes instead of four places
 *      → red “amounts come as Money to four places …”
 *   H  patch purchase-without-timestamp: Acquisition.asView does not pass createdAt on → red, the same test
 *      and “every mapping carries every field of the same name unchanged“ not (filler values are no points in time)
 *   I  SampleFiller.instanceGetters without the static filter → red “the counterpart of a getter is never the
 *      static annotation holder” (WantedItem.getCurrency-…$annotations is listed)
 *   J  patch chart-day-unreadable-kept: an unreadable point day becomes Instant.EPOCH
 *      → red “the chart's days are points in time, an unreadable day drops its point”
 *   K  in TextPart.asView `holding = false` → red “a tile's codes arrive as parts …” (holding=false)
 */
class UiModelFigureTest {

    @Test
    fun `the start state computes the share, without a total there is none`() {
        val half = testStartupStatus(ready = false, stepParts = listOf(testTextPart("csv_parts")), progress = 5.0, total = 10).asView()
        assertEquals(0.5f, half.share!!, 0.0001f)
        assertEquals("the step as codes", listOf(TextPartView("csv_parts")), half.step)
        assertNull("without a total there is no share", testStartupStatus(progress = 3.0, total = 0).asView().share)
        assertEquals("never over 100 %", 1f, testStartupStatus(progress = 12.0, total = 10).asView().share!!, 0f)
    }

    @Test
    fun `the overview's chart says by month and by day as a flag`() {
        val c = testOverviewChart(
            resolution = "month",
            enoughHistory = true,
            xTicks = listOf(
                testOverviewXTick(date = "2026-10-01", xFrac = 0.3, labelKind = "month"),
                testOverviewXTick(date = "2026-10-08", xFrac = 0.6, labelKind = "day")
            )
        ).asView()
        assertTrue(c.monthly)
        assertEquals(listOf(true, false), c.xTicks.map { it.monthly })
        assertFalse(testOverviewChart(resolution = "day").asView().monthly)
    }

    @Test
    fun `the chart's days are points in time, an unreadable day drops its point`() {
        val c = testOverviewChart(
            enoughHistory = true,
            points = listOf(
                testOverviewChartPoint(date = "2026-10-01", value = 10.0, xFrac = 0.0),
                testOverviewChartPoint(date = "Oktober", value = 11.0, xFrac = 0.5),
                testOverviewChartPoint(date = "2026-10-08", value = 12.0, xFrac = 1.0)
            ),
            change = testOverviewChange(percent = 20.0, since = "2026-10-01", from = 10.0, to = 12.0)
        ).asView()
        assertEquals(listOf(Instant.parse("2026-10-01T00:00:00Z"), Instant.parse("2026-10-08T00:00:00Z")), c.points.map { it.date })
        assertEquals(Instant.parse("2026-10-01T00:00:00Z"), c.change!!.since)
    }

    @Test
    fun `amounts come as Money to four places, points in time as Instant, the origin as enumeration`() {
        val purchase = testAcquisition(id = 1, quantity = 2, purchasePrice = 120.3333, createdAt = "2026-09-03T15:00:32.194Z").asView()
        assertEquals(Money(1_203_333), purchase.purchasePrice)
        assertEquals(Instant.parse("2026-09-03T15:00:32.194Z"), purchase.createdAt)
        assertNull("no price stays no price, not 0", testAcquisition(id = 1, quantity = 1).asView().purchasePrice)
        assertEquals(
            "a bare day is its start in UTC",
            Instant.parse("2026-09-03T00:00:00Z"),
            testAcquisition(id = 1, quantity = 1, createdAt = "2026-09-03").asView().createdAt
        )
        assertNull("unreadable means no point in time", testAcquisition(id = 1, quantity = 1, createdAt = "gestern").asView().createdAt)
        assertEquals(Origin.MANUAL, testMinifig(figNumber = "sw0001", source = "manual").asView().source)
        assertEquals(Origin.SET, testMinifig(figNumber = "sw0001", source = "irgendwas").asView().source)
    }

    @Test
    fun `every CSV kind arrives unchanged`() {
        for (a in CsvImportKind.entries) assertEquals(a.name, a.asData().name)
        for (a in CsvKind.entries) assertEquals(a, a.asView().asData())
    }

    @Test
    fun `price alert, voucher, chart and color carry their values`() {
        val alarm = testPriceAlert(setNumber = "75192-1", direction = AlarmDirection.BELOW, threshold = 500.0).asView()
        assertTrue(alarm.below)
        assertFalse(testPriceAlert(direction = AlarmDirection.OVER).asView().below)
        assertEquals(Money(5_000_000), alarm.threshold)
        val g = testVoucher(id = 3, number = "6061", pin = "1", amount = 20.0, currency = CurrencyCode("CHF")).asView()
        assertEquals(listOf(3, Money(200_000), CurrencyCode.CHF), listOf(g.id, g.amount, g.currency))
        assertEquals(Money(7_105_000), PriceChartPoint(x = "2026-01-01", y = 710.5).asView().price)
        assertEquals(NO_COLOR, WITHOUT_COLOR)
    }

    @Test
    fun `profile, household and CSV state are prepared for the UI`() {
        assertTrue(testProfile(id = 1, username = "m", emailVerified = true).asView().emailConfirmed)
        assertFalse("false means unconfirmed", testProfile(id = 1, username = "m", emailVerified = false).asView().emailConfirmed)
        val oldField = testHouseholdStatusResponse(linkedTo = AccountName(id = 7, username = "haupt")).asView()
        assertEquals("without parents linked_to applies", listOf(AccountView(7, "haupt")), oldField.parentAccounts)
        val state = testCsvImportStatus(status = RunStatus.RUNNING, current = "75192-1").asView()
        assertEquals(listOf(0, 0, 0, 0, 0), listOf(state.total, state.done, state.ok, state.warn, state.err))
        assertEquals(RunStatus.RUNNING, state.status)
    }

    @Test
    fun `the usage of a part carries the item as header`() {
        val v = testUsingSetsResponse(
            item = testComponentHeader(number = "3001"),
            sets = listOf(testUsingSet(setNumber = "10294-1"))
        ).asView()
        assertEquals("3001", v.header?.number)
        assertEquals(listOf("10294-1"), v.sets.map { it.setNumber })
    }

    /**
     * Every mapping `asView()` to model.domain, against a server model in which
     * every field carries its own value: every field of the view with the same
     * name arrives unchanged, nested views and lists likewise.
     * Getters without counterpart stand in [WITHOUT_COUNTERPART] and are checked individually above.
     */
    @Test
    fun `a tile's codes arrive as parts with their values as text`() {
        val values = JsonObject(mapOf("n" to JsonPrimitive(3), "w" to JsonPrimitive("2")))
        val tile = testJobStatus(subParts = listOf(testTextPart(code = "retry_ready", values = values, ago = "holding"))).asView()
        assertEquals(listOf(TextPartView("retry_ready", mapOf("n" to "3", "w" to "2"), holding = true)), tile.parts)
        assertFalse(testTextPart(code = "all_done").asView().holding)
    }

    @Test
    fun `every mapping carries every field of the same name unchanged`() {
        val figures = SampleFiller.figures().filter { it.parameterTypes[0].simpleName !in OWN_RULES }
        assertTrue("Only ${figures.size} mappings found — search outdated?", figures.size >= 50)
        val without = sortedSetOf<String>()
        var compared = 0
        for (m in figures) {
            val dto = SampleFiller.fill(m.parameterTypes[0])
            compared += SampleFiller.compare(dto, m.invoke(null, dto), m.parameterTypes[0].simpleName, without)
        }
        assertTrue("only $compared fields compared", compared >= 300)
        assertEquals("getter without a counterpart in the server model", WITHOUT_COUNTERPART, without)
    }

    @Test
    fun `the counterpart of a getter is never the static annotation holder`() {
        val getters = SampleFiller.instanceGetters(WantedItem::class.java).map { it.name }
        assertTrue("getCurrency is missing: $getters", getters.any { it.startsWith("getCurrency-") })
        assertEquals("static holders listed", emptyList<String>(), getters.filter { it.endsWith("\$annotations") })
    }

    private companion object {
        /** Mappings with their own rule (status as enumeration, checked in BackgroundWorkTest; a text part's
         *  values as text, checked in “a tile's codes arrive …”). */
        val OWN_RULES = setOf("Job", "JobQueueResponse", "TextPart")

        /** Deliberately renamed or derived; checked in the individual tests above. */
        val WITHOUT_COUNTERPART = sortedSetOf(
            // Parts total and breakdown, checked in PartsTotalCountTest.
            "DashboardStats.getPartsFromSets", "DashboardStats.getPartsSingle",
            "PartsStats.getPartsFromSets", "PartsStats.getPartsSingle", "PartsStats.getPartsTotal",
            "PriceAlert.getBelow", "Profile.getEmailConfirmed", "StartupStatus.getShare", "StartupStatus.getUndercut",
            // The resolution and a tick's label kind become a flag; checked in “the overview's chart …”.
            "OverviewChart.getMonthly", "OverviewXTick.getMonthly",
            "UsingSetsResponse.getHeader",
            "PriceAlert.getLastlyAt", "PriceAlert.getLastlyPrice-kb79XTw", "Profile.getEmailNew",
            // The amount is named in the domain type after what it is; checked above in “price alert, voucher, chart …”.
            "PriceChartPoint.getPrice-_jXMShk",
            // The stored kind ("teil", "figur") becomes ItemKind; checked in TrashViewModelTest.
            "TrashEntry.getKind",
            // The failed rows are picked from `results`; checked in CsvFailedRowsTest.
            "CsvImportResult.getFailed",
            // sub_parts arrive as parts; checked in “a tile's codes arrive …”.
            "JobStatus.getParts",
            // step_parts arrive as step; checked in “the start state computes …”.
            "StartupStatus.getStep",
        )
    }
}
