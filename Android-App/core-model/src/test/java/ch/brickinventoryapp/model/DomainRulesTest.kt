package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.appearance.Brightness
import ch.brickinventoryapp.model.appearance.brightnessApplies
import ch.brickinventoryapp.model.domain.CatalogSort
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ChartPeriod
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.JobStatus
import ch.brickinventoryapp.model.domain.JobView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PricePerStateView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.StartStateView
import ch.brickinventoryapp.model.domain.StateValuationView
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.model.domain.isMaskedNumber
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.trust.isFingerprint
import ch.brickinventoryapp.model.util.PASSWORD_MIN_CHARS
import ch.brickinventoryapp.model.util.passwordTooShort
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/**
 * The pure rules of the domain types that no wire or store test reaches from core-model: sort orders
 * of each list, what a job allows, filters, shares and the fingerprint format of a QR code.
 *
 * Counter-checks (each alone; expected red on the named assertion, to be confirmed by the first run):
 *   WantedSort.from falling back to SetSort's table → "the wishlist knows no quantity order";
 *   FigureOrder.QUANTITY without `totalQuantity ?:` → "the quantity order counts all of a figure's copies";
 *   JobView.retryable also for OPEN → "what a job allows matches the server";
 *   StartStateView.share without coerceIn → "the start share stays within 0..1";
 *   PricePerStateView.present with used first → "new comes before used";
 *   PurchaseView.effectivePrice preferring unitPrice → "a set's purchase price wins";
 *   ColorPicker.from without isNotBlank → "a blank filter means all";
 *   isFingerprint without trim or without the size check → "a fingerprint is Base64 of exactly 32 bytes";
 *   brightnessApplies taking any saved text → "an unknown saved brightness falls back".
 */
class DomainRulesTest {

    @Test
    fun `each list reads its own sort table, unknown falls back to its default`() {
        assertEquals(WantedSort.PRICE_ASCENDING, WantedSort.from("price_asc"))
        assertEquals("the wishlist knows no quantity order", WantedSort.DEFAULT, WantedSort.from("qty_desc"))
        assertEquals(CatalogSort.PARTS_DESCENDING, CatalogSort.from("parts_desc"))
        assertEquals(CatalogSort.YEAR_DESCENDING, CatalogSort.from(null))
        assertTrue("sorted by year the catalog shows the year bar", CatalogSort.YEAR_ASCENDING.afterYear)
        assertFalse(CatalogSort.NAME.afterYear)
        assertEquals(ChartPeriod.YEAR, ChartPeriod.from("year"))
        assertEquals(ChartPeriod.MONTH, ChartPeriod.from("quarter"))
    }

    @Test
    fun `the figure orders sort in the app`() {
        val b = FigureView("b-2", quantity = 1, totalQuantity = 5)
        val a = FigureView("A-1", quantity = 3)
        val c = FigureView("c-3", quantity = 2)
        val figures = listOf(b, a, c)
        assertEquals("NAME keeps the server's order", figures, FigureOrder.NAME.sort(figures))
        assertEquals("the number order ignores case", listOf(a, b, c), FigureOrder.NUMBER.sort(figures))
        assertEquals("the quantity order counts all of a figure's copies", listOf(b, a, c), FigureOrder.QUANTITY.sort(figures))
    }

    @Test
    fun `what a job allows matches the server`() {
        val allowed = JobStatus.entries.associateWith { status -> job(status).let { it.cancellable to it.retryable } }
        assertEquals(
            mapOf(
                JobStatus.OPEN to (true to false),
                JobStatus.RUNNING to (true to false),
                JobStatus.ERROR to (false to true),
                JobStatus.CANCELLED to (false to true),
                JobStatus.DONE to (false to false),
                JobStatus.UNKNOWN to (false to false),
            ),
            allowed,
        )
        assertEquals(JobStatus.OPEN, JobStatus.from("pending"))
        assertEquals(JobStatus.CANCELLED, JobStatus.from("cancelled"))
        assertEquals("a new status of the server does not break the list", JobStatus.UNKNOWN, JobStatus.from("queued"))
    }

    @Test
    fun `the start share stays within 0 to 1 and is missing without a total`() {
        assertNull(StartStateView(ready = false, step = emptyList(), stepDetail = null, progress = 3.0, total = 0).share)
        assertEquals(0.5f, StartStateView(ready = false, step = emptyList(), stepDetail = null, progress = 5.0, total = 10).share)
        assertEquals("the start share stays within 0..1", 1f, StartStateView(true, emptyList(), null, 12.0, 10).share)
    }

    @Test
    fun `valuations per condition, new comes before used`() {
        val used = StateValuationView(marketPrice = Money(10_000))
        val new = StateValuationView(marketPrice = Money(20_000))
        assertEquals(listOf(Condition.USED to used), PricePerStateView(used = used).present())
        assertEquals("new comes before used", listOf(Condition.NEW to new, Condition.USED to used), PricePerStateView(new, used).present())
        assertEquals(emptyList<Pair<Condition, StateValuationView>>(), PricePerStateView().present())
    }

    @Test
    fun `a set's purchase price wins over a part's unit price`() {
        val set = PurchaseView(1, 1, purchasePrice = Money(1), unitPrice = Money(2))
        assertEquals("a set's purchase price wins", Money(1), set.effectivePrice)
        assertEquals(Money(2), PurchaseView(1, 1, unitPrice = Money(2)).effectivePrice)
        assertNull(PurchaseView(1, 1).effectivePrice)
    }

    @Test
    fun `a blank filter means all, anything else filters by its name`() {
        assertEquals("a blank filter means all", ColorPicker.All, ColorPicker.from("  "))
        assertNull(ColorPicker.from(null).value)
        assertEquals("Red", ColorPicker.from("Red").value)
        assertEquals(CategoryChoice.All, CategoryChoice.from(""))
        assertEquals(CategoryChoice.Category("Technic"), CategoryChoice.from("Technic"))
        assertEquals("Technic", CategoryChoice.from("Technic").value)
    }

    @Test
    fun `a fingerprint is Base64 of exactly 32 bytes`() {
        val fp = Base64.getEncoder().encodeToString(ByteArray(32) { it.toByte() })
        assertTrue(isFingerprint(fp))
        assertTrue("whitespace around a scanned value does not count", isFingerprint(" $fp\n"))
        assertFalse(isFingerprint(Base64.getEncoder().encodeToString(ByteArray(31))))
        assertFalse(isFingerprint("not base64!"))
        assertFalse(isFingerprint(null))
    }

    @Test
    fun `small rules of the server and the store`() {
        assertTrue("the server's mask is no card number", isMaskedNumber("…1234"))
        assertFalse(isMaskedNumber("1234"))
        assertTrue(passwordTooShort("x".repeat(PASSWORD_MIN_CHARS - 1)))
        assertFalse(passwordTooShort("x".repeat(PASSWORD_MIN_CHARS)))
        assertEquals(1, Local(listOf(1, 2), state = 5L).single)
        assertNull("never loaded: no row", Local(emptyList<Int>(), state = null).single)
        assertEquals(ItemKind.FIG, ItemKind.from("fig"))
        assertThrows(NoSuchElementException::class.java) { ItemKind.from("figure") }
        assertTrue("data from the store is marked as old", Outcome.Success(1, state = 5L).stale)
        assertFalse(Outcome.Success(1).stale)
    }

    @Test
    fun `the brightness choice survives the update from the earlier yes or no`() {
        assertEquals(Brightness.SYSTEM, brightnessApplies(null, null))
        assertEquals(Brightness.LIGHT, brightnessApplies(null, false))
        assertEquals(Brightness.DARK, brightnessApplies(Brightness.DARK, false))
        assertEquals("an unknown saved brightness falls back", Brightness.SYSTEM, brightnessApplies("purple", true))
    }

    private fun job(status: JobStatus) = JobView(
        id = "j",
        kind = "images",
        status = status,
        attempt = 1,
        maxAttempts = 3,
        scheduled = false,
        dueFrom = null,
        progressCount = null,
        error = null,
        setNumber = null,
    )
}
