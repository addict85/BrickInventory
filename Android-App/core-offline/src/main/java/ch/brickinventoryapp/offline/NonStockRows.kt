package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.CatalogMetaView
import ch.brickinventoryapp.model.domain.CatalogThemeView
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.domain.StockLocationView
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.parseInstant

/** Row ↔ domain type of the compartments beside the stock: vouchers, price alerts, key figures,
 * catalog metadata, storage locations. */
internal object NonStockRows {
    /** The PIN is dropped here: it never belongs on disk. */
    fun voucher(g: VoucherView) = VoucherRow(
        g.id,
        g.number,
        g.amount.asDouble(),
        g.currency,
        g.hasPdf,
        time(g.createdAt),
        null,
        time(g.balanceCheckedAt)
    )

    fun voucher(row: VoucherRow) = VoucherView(
        id = row.id,
        number = row.number,
        pin = null,
        amount = row.amount.asMoneyRequired(),
        currency = row.currency,
        hasPdf = row.hasPdf,
        createdAt = parseInstant(row.createdAt),
        balanceCheckedAt = parseInstant(row.balanceCheckedAt)
    )

    fun alarm(a: PriceAlertView) = AlarmRow(
        a.setNumber, a.condition, a.direction, a.threshold.asDouble(), a.currencyCode, a.triggered,
        time(a.lastAt), a.lastPrice?.asDouble(), a.name, a.imageLocal, a.imageUrl, a.setImgUrl, a.owns
    )

    fun alarm(row: AlarmRow) = PriceAlertView(
        setNumber = row.setNumber, condition = row.condition, direction = row.direction,
        threshold = row.threshold.asMoneyRequired(), currencyCode = row.currencyCode, triggered = row.triggered,
        lastAt = parseInstant(
            row.lastAt
        ),
        lastPrice = row.lastPrice.asMoney(), name = row.name, imageLocal = row.imageLocal, imageUrl = row.imageUrl,
        setImgUrl = row.setImgUrl,
        owns = row.owns
    )

    fun metrics(k: MetricsView) = MetricsRow(
        true,
        MetricsValuesRow(
            totalSets = k.totalSets,
            totalQuantity = k.totalQuantity,
            totalInstructions = k.totalInstructions,
            totalParts = k.totalParts,
            setParts = k.partsFromSets,
            manualParts = k.partsSingle,
            totalMinifigs = k.totalMinifigs
        )
    )

    /** A row without values (older version, server without stats) is no key figure but unreadable. */
    fun metrics(row: MetricsRow) = checkNotNull(row.stats) { "Metrics without values" }.let { d ->
        MetricsView(
            totalSets = d.totalSets,
            totalQuantity = d.totalQuantity,
            totalInstructions = d.totalInstructions,
            totalParts = d.totalParts,
            totalMinifigs = d.totalMinifigs,
            partsFromSets = d.setParts ?: d.manualParts?.let { d.totalParts - it },
            partsSingle = d.manualParts
        )
    }

    fun catalogMeta(m: CatalogMetaView) = CatalogMetaRow(
        true,
        m.themes.map { CatalogThemeRow(it.id, it.name, it.setCount) },
        m.yearMin,
        m.yearMax
    )

    fun catalogMeta(row: CatalogMetaRow) = CatalogMetaView(
        row.themes.map { CatalogThemeView(id = it.id, name = it.name, setCount = it.countSets) },
        row.yearMin,
        row.yearMax
    )

    fun stock(v: StockLocationView) = StockRow(v.location.id, v.location.userId, v.location.name, v.default)

    fun stock(row: StockRow) = StockLocationView(
        location = LocationEntryView(id = row.id, userId = row.userId, name = row.name),
        default = row.default
    )
}
