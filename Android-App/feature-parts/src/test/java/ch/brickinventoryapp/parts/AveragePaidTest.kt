package ch.brickinventoryapp.parts

import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.parts.ui.screens.averagePaid
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The purchase-price tile of a manual part falls back to its purchases: per piece, weighted by
 * quantity like the server's avg_purchase_price, unpriced purchases left out.
 *
 * Counter-check (run here): plain mean of the prices instead of weighting → red “weighted by quantity …”.
 */
class AveragePaidTest {

    @Test
    fun `weighted by quantity, purchases without a price left out`() {
        val acquisitions = listOf(
            PurchaseView(id = 1, quantity = 8, unitPrice = Money.from(0.96)),
            PurchaseView(id = 2, quantity = 4, unitPrice = Money.from(0.48)),
            PurchaseView(id = 3, quantity = 5),
        )
        assertEquals(Money.from(0.80), averagePaid(acquisitions))
    }

    @Test
    fun `without a priced purchase there is no average`() {
        assertNull(averagePaid(emptyList()))
        assertNull(averagePaid(listOf(PurchaseView(id = 1, quantity = 3))))
    }
}
