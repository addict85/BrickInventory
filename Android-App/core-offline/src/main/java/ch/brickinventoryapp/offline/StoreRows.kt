package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.AccountView
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.BrickLinkView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.InstructionView
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.WantedItemAlertView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.parseInstant
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant

/*
 * The store form of every compartment, version 1. The field names are frozen to the
 * server model's names of version 1: older rows stay readable, and a
 * change to the domain type changes only the mapping here, not the disk.
 */

@Serializable
internal data class SetRow(
    @SerialName("set_number") val setNumber: String,
    val name: String? = null,
    val year: Int? = null,
    val theme: String? = null,
    val pieces: Int? = null,
    val minifigs: Int? = null,
    val quantity: Int = 1,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("added_at") val addedAt: String? = null,
    val condition: Condition? = null,
    val storage: String? = null,
    val conditions: List<Condition> = emptyList(),
    val owners: List<AccountRow> = emptyList(),
    @SerialName("max_purchase_price") val maxPurchasePrice: Double? = null,
    @SerialName("avg_purchase_price") val avgPurchasePrice: Double? = null,
    @SerialName("used_count") val usedCount: Int? = null,
    val instructions: List<InstructionRow> = emptyList(),
    val bricklink: BrickLinkRow? = null,
    @SerialName("preisvergleich_url") val priceComparisonUrl: String? = null,
)

@Serializable
internal data class AccountRow(val id: Int = 0, val username: String = "")

@Serializable
internal data class InstructionRow(
    val id: Int? = null,
    val url: String,
    val description: String? = null,
    @SerialName("local_path") val localPath: String? = null,
    @SerialName("is_manual") val isManual: Boolean = false,
)

@Serializable
internal data class BrickLinkRow(
    val type: String = "SET",
    val number: String = "",
    val url: String? = null,
    val exact: Boolean = true,
    val resolved: Boolean = false,
)

@Serializable
internal data class WantedRow(
    @SerialName("set_number") val setNumber: String = "",
    val condition: Condition = Condition.NEW,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("user_id") val userId: Int = 0,
    val name: String? = null,
    val year: Int? = null,
    @SerialName("num_parts") val numParts: Int? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("marktpreis") val marketPrice: Double? = null,
    @SerialName("waehrung") val currency: CurrencyCode = CurrencyCode.EUR,
    val owned: Boolean = false,
    @SerialName("alarm") val alert: WantedAlertRow? = null,
    @SerialName("preisvergleich_url") val priceComparisonUrl: String? = null,
)

@Serializable
internal data class WantedAlertRow(
    @SerialName("richtung") val direction: AlertDirection = AlertDirection.BELOW,
    @SerialName("schwelle") val threshold: Double = 0.0,
    @SerialName("ausgeloest") val triggered: Boolean = false,
)

@Serializable
internal data class PartRow(
    @SerialName("part_number") val partNumber: String,
    @SerialName("bl_part_number") val blPartNumber: String? = null,
    @SerialName("part_name") val partName: String? = null,
    @SerialName("color_id") val colorId: Int = NO_COLOR,
    @SerialName("bl_color_id") val blColorId: Int? = null,
    @SerialName("color_name") val colorName: String? = null,
    @SerialName("color_hex") val colorHex: String? = null,
    @SerialName("category_name") val categoryName: String? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("total_quantity") val totalQuantity: Int = 0,
    @SerialName("in_sets") val inSets: String? = null,
    @SerialName("is_spare") val isSpare: Boolean = false,
)

/** A place in the supply; [default] marks the star the server sends next to the list. */
@Serializable
internal data class StockRow(
    val id: Int,
    @SerialName(
        "user_id"
    ) val userId: Int,
    val name: String,
    @SerialName("vorgabe") val default: Boolean
)

@Serializable
internal data class MinifigRow(
    val id: Int? = null,
    @SerialName("in_sets") val inSets: String? = null,
    @SerialName("owner_ids") val ownerIds: List<Int> = emptyList(),
    @SerialName("set_number") val setNumber: String? = null,
    val storage: String? = null,
    @SerialName("unit_price") val unitPrice: Double? = null,
    @SerialName("fig_number") val figNumber: String,
    val condition: Condition? = null,
    val conditions: List<Condition> = emptyList(),
    @SerialName("owners") val owner: List<AccountRow> = emptyList(),
    @SerialName("avg_purchase_price") val averagePurchasePrice: Double? = null,
    @SerialName("fig_name") val figName: String? = null,
    val quantity: Int = 1,
    @SerialName("total_quantity") val totalQuantity: Int? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    val source: String = "set",
    @SerialName("set_added_at") val setAddedAt: String? = null,
)

/** A purchase on a manual part or a figure. */
@Serializable
internal data class ValuationPurchaseRow(
    val id: Int = 0,
    val condition: Condition = Condition.NEW,
    val quantity: Int = 1,
    @SerialName("purchase_price") val purchasePrice: Double? = null,
    @SerialName("avg_price") val averagePrice: Double? = null,
    @SerialName("total_avg") val totalAvg: String? = null,
    @SerialName("wert_gesamt") val valueTotal: Double? = null,
    @SerialName("pnl_prozent") val pnlPercent: Double? = null,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("kaufpreis_original") val purchasePriceOriginal: Double = 0.0,
    @SerialName("kaufpreis_waehrung") val purchasePriceCurrency: String = "",
    @SerialName("price_estimated") val priceEstimated: Boolean = false,
    @SerialName("purchase_total") val purchaseTotal: Double? = null,
)

/** A manually entered part with its valuation. */
@Serializable
internal data class ManualPartRow(
    @SerialName("ausstehend") val pending: Boolean = false,
    @SerialName("from_cache") val fromCache: Boolean = false,
    @SerialName("max_price") val priceMax: Double? = null,
    @SerialName("min_price") val priceMin: Double? = null,
    @SerialName("acq_count") val purchaseCount: Int? = null,
    @SerialName("used_count") val usedCount: Int? = null,
    @SerialName("category_name") val categoryName: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    val source: String? = null,
    val id: Int? = null,
    @SerialName("part_number") val partNumber: String = "",
    @SerialName("bl_part_number") val blPartNumber: String? = null,
    @SerialName("part_name") val partName: String? = null,
    @SerialName("color_id") val colorId: Int = NO_COLOR,
    @SerialName("color_name") val colorName: String? = null,
    @SerialName("color_hex") val colorHex: String? = null,
    val quantity: Int = 1,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("unit_price") val unitPrice: Double? = null,
    @SerialName("purchase_price") val purchasePrice: Double? = null,
    @SerialName("avg_purchase_price") val averagePurchasePrice: Double? = null,
    @SerialName("avg_price") val averagePrice: Double? = null,
    @SerialName("pnl_prozent") val pnlPercent: Double? = null,
    @SerialName("wert_gesamt") val valueTotal: Double? = null,
    val condition: Condition? = null,
    val conditions: List<Condition> = emptyList(),
    @SerialName("user_id") val accountId: Int? = null,
    @SerialName("owners") val owner: List<AccountRow> = emptyList(),
    val acquisitions: List<ValuationPurchaseRow> = emptyList(),
    val storage: String? = null,
    @SerialName("purchase_total") val purchaseTotal: Double? = null,
    val version: String? = null,
)

/** A manually entered figure with its valuation. */
@Serializable
internal data class ManualMinifigRow(
    @SerialName("ausstehend") val pending: Boolean = false,
    @SerialName("from_cache") val fromCache: Boolean = false,
    @SerialName("max_price") val priceMax: Double? = null,
    @SerialName("min_price") val priceMin: Double? = null,
    @SerialName("set_number") val setNumber: String? = null,
    val source: String? = null,
    @SerialName("storage_id") val storageId: Int? = null,
    @SerialName("acq_count") val purchaseCount: Int? = null,
    @SerialName("used_count") val usedCount: Int? = null,
    val id: Int? = null,
    @SerialName("fig_number") val figNumber: String = "",
    @SerialName("bl_fig_number") val blFigNumber: String? = null,
    @SerialName("fig_name") val figName: String? = null,
    val quantity: Int = 1,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("unit_price") val unitPrice: Double? = null,
    @SerialName("purchase_price") val purchasePrice: Double? = null,
    @SerialName("avg_purchase_price") val averagePurchasePrice: Double? = null,
    @SerialName("avg_price") val averagePrice: Double? = null,
    @SerialName("pnl_prozent") val pnlPercent: Double? = null,
    @SerialName("wert_gesamt") val valueTotal: Double? = null,
    val condition: Condition? = null,
    val conditions: List<Condition> = emptyList(),
    @SerialName("user_id") val accountId: Int? = null,
    @SerialName("owners") val owner: List<AccountRow> = emptyList(),
    val acquisitions: List<ValuationPurchaseRow> = emptyList(),
    val storage: String? = null,
    @SerialName("purchase_total") val purchaseTotal: Double? = null,
    val version: String? = null,
)

/** Without PIN: it never lies on disk (VouchersRepository.withoutSecret). */
@Serializable
internal data class VoucherRow(
    val id: Int = 0,
    val number: String = "",
    val amount: Double = 0.0,
    val currency: CurrencyCode = CurrencyCode.CHF,
    @SerialName("hat_pdf") val hasPdf: Boolean = false,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("updated_at") val updatedAt: String? = null,
    @SerialName("guthaben_geprueft_am") val balanceCheckedAt: String? = null,
)

@Serializable
internal data class AlertRow(
    @SerialName("set_number") val setNumber: String = "",
    val condition: Condition = Condition.NEW,
    @SerialName("richtung") val direction: AlertDirection = AlertDirection.BELOW,
    @SerialName("schwelle") val threshold: Double = 0.0,
    @SerialName("currency_code") val currencyCode: CurrencyCode = CurrencyCode.NONE,
    @SerialName("ausgeloest") val triggered: Boolean = false,
    @SerialName("zuletzt_am") val lastAt: String? = null,
    @SerialName("zuletzt_preis") val lastPrice: Double? = null,
    val name: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("set_img_url") val setImgUrl: String? = null,
    @SerialName("besitzt") val owns: Boolean = true,
)

/** The key figures of the collection; [stats] is missing if the server sent none. */
@Serializable
internal data class MetricsRow(val success: Boolean = true, val stats: MetricsValuesRow? = null)

@Serializable
internal data class MetricsValuesRow(
    val currency: String? = null,
    @SerialName("default_condition") val defaultCondition: String? = null,
    @SerialName("user_default_condition") val accountDefaultState: String? = null,
    @SerialName("total_sets") val totalSets: Int = 0,
    @SerialName("total_quantity") val totalQuantity: Int = 0,
    @SerialName("total_pieces") val totalPieces: Int = 0,
    @SerialName("total_instructions") val totalInstructions: Int = 0,
    @SerialName("total_parts") val totalParts: Int = 0,
    @SerialName("set_parts") val setParts: Int? = null,
    @SerialName("manual_parts") val manualParts: Int? = null,
    @SerialName("total_minifigs") val totalMinifigs: Int = 0,
)

@Serializable
internal data class CatalogMetaRow(
    val success: Boolean = true,
    val themes: List<CatalogThemeRow> = emptyList(),
    @SerialName("year_min") val yearMin: Int? = null,
    @SerialName("year_max") val yearMax: Int? = null,
    @SerialName("year_counts") val yearCounts: List<CatalogYearRow> = emptyList(),
)

@Serializable
internal data class CatalogThemeRow(val id: Int = 0, val name: String = "", @SerialName("set_count") val countSets: Int = 0)

@Serializable
internal data class CatalogYearRow(val year: Int = 0, val n: Int = 0)

/*
 * Row ↔ domain type. Amounts lie as numbers, points in time as ISO text as before; what only the
 * server's response carried (price range, cache marker), stays empty when writing.
 */
internal object StoreRows {
    fun set(s: SetView) = SetRow(
        s.setNumber, s.name, s.year, s.theme, s.pieces, s.minifigs, s.quantity, s.imageUrl,
        s.imageLocal, time(s.addedAt), s.condition, s.storage, s.conditions, s.owners.map(::account),
        s.maxPurchasePrice?.asDouble(), s.avgPurchasePrice?.asDouble(), s.usedCount,
        s.instructions.map { InstructionRow(it.id, it.url, it.description, it.localPath, it.isManual) },
        s.bricklink?.let { BrickLinkRow(it.type, it.number, it.url, it.exact, it.resolved) }, s.priceComparisonUrl
    )

    fun set(row: SetRow) = SetView(
        setNumber = row.setNumber, name = row.name, year = row.year, theme = row.theme, pieces = row.pieces,
        minifigs = row.minifigs, quantity = row.quantity, imageUrl = row.imageUrl, imageLocal = row.imageLocal,
        addedAt = parseInstant(row.addedAt),
        condition = row.condition, storage = row.storage, conditions = row.conditions, owners = row.owners.map(::account),
        maxPurchasePrice = row.maxPurchasePrice.asMoney(), avgPurchasePrice = row.avgPurchasePrice.asMoney(),
        usedCount = row.usedCount ?: 0,
        instructions = row.instructions.map {
            InstructionView(
                id = it.id ?: 0,
                url = it.url,
                description = it.description,
                localPath = it.localPath,
                isManual = it.isManual
            )
        },
        bricklink = row.bricklink?.let {
            BrickLinkView(
                type = it.type,
                number = it.number,
                url = it.url,
                exact = it.exact,
                resolved = it.resolved
            )
        },
        priceComparisonUrl = row.priceComparisonUrl
    )

    fun wanted(m: WantedItemView) = WantedRow(
        m.setNumber, m.condition, time(m.createdAt), m.userId, m.name, m.year, m.numParts,
        m.imageUrl, m.imageLocal, m.marketPrice?.asDouble(), m.currency, m.owned,
        m.alert?.let { WantedAlertRow(it.direction, it.threshold.asDouble(), it.triggered) }, m.priceComparisonUrl
    )

    fun wanted(row: WantedRow) = WantedItemView(
        setNumber = row.setNumber, condition = row.condition, createdAt = parseInstant(row.createdAt),
        userId = row.userId, name = row.name, year = row.year, numParts = row.numParts, imageUrl = row.imageUrl,
        imageLocal = row.imageLocal,
        marketPrice = row.marketPrice.asMoney(), currency = row.currency, owned = row.owned,
        alert = row.alert?.let {
            WantedItemAlertView(
                direction = it.direction,
                threshold = it.threshold.asMoneyRequired(),
                triggered = it.triggered
            )
        },
        priceComparisonUrl = row.priceComparisonUrl
    )

    fun part(p: PartView) = PartRow(
        p.partNumber, p.blPartNumber, p.partName, p.colorId, p.blColorId, p.colorName,
        p.colorHex, p.categoryName, p.imageUrl, p.imageLocal, p.totalQuantity, p.inSets, p.isSpare
    )

    fun part(row: PartRow) = PartView(
        partNumber = row.partNumber, blPartNumber = row.blPartNumber, partName = row.partName, colorId = row.colorId,
        blColorId = row.blColorId, colorName = row.colorName, colorHex = row.colorHex, categoryName = row.categoryName,
        imageUrl = row.imageUrl,
        imageLocal = row.imageLocal, totalQuantity = row.totalQuantity, inSets = row.inSets, isSpare = row.isSpare
    )

    fun figure(m: FigureView) = MinifigRow(
        figNumber = m.figNumber, condition = m.condition, conditions = m.conditions,
        owner = m.owners.map(::account), averagePurchasePrice = m.avgPurchasePrice?.asDouble(), figName = m.figName, quantity = m.quantity,
        totalQuantity = m.totalQuantity, imageUrl = m.imageUrl, imageLocal = m.imageLocal, source = m.source.identifier,
        setAddedAt = time(
            m.setAddedAt
        )
    )

    fun figure(row: MinifigRow) = FigureView(
        figNumber = row.figNumber, condition = row.condition, conditions = row.conditions,
        owners = row.owner.map(::account), avgPurchasePrice = row.averagePurchasePrice.asMoney(), figName = row.figName,
        quantity = row.quantity,
        totalQuantity = row.totalQuantity, imageUrl = row.imageUrl, imageLocal = row.imageLocal, source = Origin.from(row.source),
        setAddedAt = parseInstant(row.setAddedAt)
    )
}

internal fun time(t: Instant?) = t?.toString()

internal fun account(k: AccountView) = AccountRow(k.id, k.username)
internal fun account(row: AccountRow) = AccountView(id = row.id, username = row.username)
