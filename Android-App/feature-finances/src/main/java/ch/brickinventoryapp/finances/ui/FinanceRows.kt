package ch.brickinventoryapp.finances.ui

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.ValuationSetView

/**
 * What a card of the finance list shows. The numbers come already rounded from the
 * server (value_total, pnl_percent); only purchase times quantity is formed here, as on the web.
 */
data class FinanceRow(
    val key: String,
    val quantity: Int,
    /** Market value of the row; null = no market price. */
    val value: Money?,
    val purchasePrice: Money?,
    /** State of the entry; null for an item without entries. */
    val condition: Condition?,
    val pnlPercent: Double?,
) {
    /**
     * The purchase of all copies of the row. The server delivers the purchase price per copy, but the
     * market value for the whole row (value_total); placed side by side,
     * „Kauf: 400“ next to „899.90“ with two copies read like a profit of 125 %.
     */
    val purchaseTotal: Money?
        get() = purchasePrice?.let { it * quantity.coerceAtLeast(1) }
}

/**
 * One card per purchase price, as soon as there are several — each with the market price
 * of its own condition. Otherwise one card for the item (the single entry or
 * none).
 */
private fun <T> perPurchasePrice(items: List<T>, entries: (T) -> List<ValuationPurchaseView>) =
    items.flatMap { e ->
        val a = entries(e)
        if (a.size > 1) a.map { e to it } else listOf(e to a.firstOrNull())
    }

fun setRows(sets: List<ValuationSetView>): List<Pair<ValuationSetView, FinanceRow>> =
    perPurchasePrice(sets) { it.acquisitions }.map { (s, acq) ->
        s to FinanceRow(
            key = "${s.setNumber}#${acq?.id ?: 0}",
            quantity = acq?.quantity ?: s.quantity,
            value = acq?.valueTotal ?: s.valueTotal,
            purchasePrice = acq?.purchasePrice ?: s.purchasePrice,
            condition = acq?.condition,
            // With an entry only its own P&L counts: if its purchase price is missing, there is none.
            pnlPercent = if (acq != null) acq.pnlPercent else s.pnlPercent,
        )
    }

internal fun partRows(parts: List<ManualPartView>): List<Pair<ManualPartView, FinanceRow>> =
    perPurchasePrice(parts) { it.acquisitions }.map { (p, acq) ->
        p to FinanceRow("part_${p.id}#${acq?.id ?: 0}", acq?.quantity ?: p.quantity,
            acq?.valueTotal ?: p.valueTotal, acq?.purchasePrice ?: p.purchasePrice,
            acq?.condition, acq?.pnlPercent ?: p.pnlPercent)
    }

internal fun minifigRows(figs: List<ManualMinifigView>): List<Pair<ManualMinifigView, FinanceRow>> =
    perPurchasePrice(figs) { it.acquisitions }.map { (f, acq) ->
        f to FinanceRow("fig_${f.id}#${acq?.id ?: 0}", acq?.quantity ?: f.quantity,
            acq?.valueTotal ?: f.valueTotal, acq?.purchasePrice ?: f.purchasePrice,
            acq?.condition, acq?.pnlPercent ?: f.pnlPercent)
    }
