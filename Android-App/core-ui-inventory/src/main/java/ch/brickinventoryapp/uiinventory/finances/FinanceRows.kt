package ch.brickinventoryapp.uiinventory.finances

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.ValuationSetView

/**
 * What a card of the finance list shows, as the server computed it (value_total, purchase_total,
 * pnl_percent): the app only formats. Purchase and value both stand for the whole row; a unit
 * price beside a row total read like a profit of 125 %.
 */
public data class FinanceRow(
    val key: String,
    val quantity: Int,
    /** Market value of the row; null = no market price. */
    val value: Money?,
    val purchasePrice: Money?,
    /** State of the entry; null for an item without entries. */
    val condition: Condition?,
    val pnlPercent: Double?,
    /** The purchase of all copies of the row. */
    val purchaseTotal: Money? = null,
)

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

public fun setRows(sets: List<ValuationSetView>): List<Pair<ValuationSetView, FinanceRow>> =
    perPurchasePrice(sets) { it.acquisitions }.map { (s, acq) ->
        s to FinanceRow(
            key = "${s.setNumber}#${acq?.id ?: 0}",
            quantity = acq?.quantity ?: s.quantity,
            value = acq?.valueTotal ?: s.valueTotal,
            purchasePrice = acq?.purchasePrice ?: s.purchasePrice,
            condition = acq?.condition,
            // With an entry only its own P&L counts: if its purchase price is missing, there is none.
            pnlPercent = if (acq != null) acq.pnlPercent else s.pnlPercent,
            purchaseTotal = if (acq != null) acq.purchaseTotal else s.purchaseTotal,
        )
    }

public fun partRows(parts: List<ManualPartView>): List<Pair<ManualPartView, FinanceRow>> =
    perPurchasePrice(parts) { it.acquisitions }.map { (p, acq) ->
        p to FinanceRow(
            "part_${p.id}#${acq?.id ?: 0}", acq?.quantity ?: p.quantity,
            acq?.valueTotal ?: p.valueTotal, acq?.purchasePrice ?: p.purchasePrice,
            acq?.condition, acq?.pnlPercent ?: p.pnlPercent, acq?.purchaseTotal ?: p.purchaseTotal
        )
    }

public fun minifigRows(figs: List<ManualMinifigView>): List<Pair<ManualMinifigView, FinanceRow>> =
    perPurchasePrice(figs) { it.acquisitions }.map { (f, acq) ->
        f to FinanceRow(
            "fig_${f.id}#${acq?.id ?: 0}", acq?.quantity ?: f.quantity,
            acq?.valueTotal ?: f.valueTotal, acq?.purchasePrice ?: f.purchasePrice,
            acq?.condition, acq?.pnlPercent ?: f.pnlPercent, acq?.purchaseTotal ?: f.purchaseTotal
        )
    }
