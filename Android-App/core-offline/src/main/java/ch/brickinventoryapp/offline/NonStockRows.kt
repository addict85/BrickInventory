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

    fun voucher(z: VoucherRow) = VoucherView(
        id = z.id,
        number = z.number,
        pin = null,
        amount = z.amount.asMoneyRequired(),
        currency = z.currency,
        hasPdf = z.hasPdf,
        createdAt = parseInstant(z.createdAt),
        balanceCheckedAt = parseInstant(z.balanceCheckedAt)
    )

    fun alarm(a: PriceAlertView) = AlarmRow(
        a.setNumber, a.condition, a.direction, a.threshold.asDouble(), a.currencyCode, a.triggered,
        time(a.lastlyAt), a.lastlyPrice?.asDouble(), a.name, a.imageLocal, a.imageUrl, a.setImgUrl, a.owns
    )

    fun alarm(z: AlarmRow) = PriceAlertView(
        setNumber = z.setNumber, condition = z.condition, direction = z.direction,
        threshold = z.threshold.asMoneyRequired(), currencyCode = z.currencyCode, triggered = z.triggered,
        lastlyAt = parseInstant(
            z.lastlyAt
        ),
        lastlyPrice = z.lastlyPrice.asMoney(), name = z.name, imageLocal = z.imageLocal, imageUrl = z.imageUrl, setImgUrl = z.setImgUrl,
        owns = z.owns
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
    fun metrics(z: MetricsRow) = checkNotNull(z.stats) { "Metrics without values" }.let { d ->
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

    fun catalogMeta(z: CatalogMetaRow) = CatalogMetaView(
        z.themes.map { CatalogThemeView(id = it.id, name = it.name, setCount = it.countSets) },
        z.yearMin,
        z.yearMax
    )

    fun stock(v: StockLocationView) = StockRow(v.location.id, v.location.userId, v.location.name, v.default)

    fun stock(z: StockRow) = StockLocationView(
        location = LocationEntryView(id = z.id, userId = z.userId, name = z.name),
        default = z.default
    )
}
