// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")

package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class ConditionValuation(
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPctText: String? = null,
    @SerialName("pnl_percent") val pnlPct: Double?,
)

@Serializable
public data class DashboardStats(
    @SerialName("currency") val currency: String,
    @SerialName("default_condition") val defaultCondition: String,
    @SerialName("user_default_condition") val userDefaultCondition: String?,
    @SerialName("total_sets") val totalSets: Int,
    @SerialName("total_quantity") val totalQuantity: Int,
    @SerialName("total_pieces") val totalPieces: Int,
    @SerialName("total_instructions") val totalInstructions: Int,
    @SerialName("total_parts") val totalParts: Int,
    @SerialName("set_parts") val setParts: Int? = null,
    @SerialName("manual_parts") val manualParts: Int? = null,
    @SerialName("total_minifigs") val totalMinifigs: Int,
)

@Serializable
public data class FigsValuationResponse(
    @SerialName("converted_purchase_prices") val convertedPurchasePrices: Int,
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("next_cursor") val nextCursor: String? = null,
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("figs") val figs: List<FigValuationItem>,
    @Deprecated("deprecated, dropped with API version 3; use value_total instead", level = DeprecationLevel.ERROR)
    @SerialName("total_value") val totalValue: String? = null,
    @SerialName("value_total") val valueTotal: Double,
    @SerialName("prices_pending") val pricesPending: Int,
    @SerialName("foreign_currency_purchases") val foreignCurrencyPurchases: Int,
)

@Serializable
public data class FinanceCurveResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("as_of") val asOf: String,
    @SerialName("currency") val currency: String,
    @SerialName("chart") val chart: OverviewChart,
)

@Serializable
public data class FinanceOverviewResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("as_of") val asOf: String,
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("prices_oldest_at") val pricesOldestAt: String?,
    @SerialName("cards") val cards: OverviewCards,
    @SerialName("positions") val positions: OverviewPositions,
    @SerialName("excluded") val excluded: OverviewExcluded,
    @SerialName("sections") val sections: OverviewSections,
    @SerialName("price_range") val priceRange: OverviewPriceRange?,
    @SerialName("day_change") val dayChange: OverviewDayChange?,
    @SerialName("chart") val chart: OverviewChart,
    @SerialName("pieces") val pieces: FinanceOverviewResponsePieces? = null,
)

@Serializable
public data class FinanceOverviewResponsePieces(
    @SerialName("parts") val parts: List<FinanceOverviewResponsePiecesPartsEntry>,
    @SerialName("figs") val figs: List<FinanceOverviewResponsePiecesFigsEntry>,
)

@Serializable
public data class FinanceOverviewResponsePiecesFigsEntry(
    @SerialName("id") val id: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("user_id") val userId: Int?,
    @SerialName("owners") val owners: List<FinanceOverviewResponsePiecesFigsEntryOwnersEntry> = emptyList(),
    @SerialName("fig_number") val figNumber: String,
    @SerialName("bl_fig_number") val blFigNumber: String?,
    @SerialName("fig_name") val figName: String?,
    @SerialName("set_number") val setNumber: String?,
    @SerialName("source") val source: String?,
    @SerialName("storage_id") val storageId: Int?,
    @SerialName("pending") val pending: Boolean = false,
    @SerialName("from_cache") val fromCache: Boolean = false,
    @SerialName("max_price") val maxPrice: Double? = null,
    @SerialName("min_price") val minPrice: Double? = null,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @Deprecated("deprecated, dropped with API version 3; use avg_price instead", level = DeprecationLevel.ERROR)
    @SerialName("qty_avg_price") val qtyAvgPrice: Double? = null,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @Deprecated("deprecated, dropped with API version 3; use value_total instead", level = DeprecationLevel.ERROR)
    @SerialName("display_value") val displayValue: String? = null,
    @Deprecated("deprecated, dropped with API version 3; use value_total instead", level = DeprecationLevel.ERROR)
    @SerialName("total_value") val totalValue: String? = null,
    @SerialName("value_total") val valueTotal: Double?,
    @SerialName("acquisitions") val acquisitions: List<FinanceOverviewResponsePiecesFigsEntryAcquisitionsEntry>,
)

@Serializable
public data class FinanceOverviewResponsePiecesFigsEntryAcquisitionsEntry(
    @SerialName("id") val id: Int,
    @SerialName("condition") val condition: String,
    @SerialName("quantity") val quantity: Int,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("total_avg") val totalAvg: String?,
    @SerialName("value_total") val valueTotal: Double?,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("created_at") val createdAt: String?,
    @SerialName("original_purchase_price") val originalPurchasePrice: Double = 0.0,
    @SerialName("original_purchase_total") val originalPurchaseTotal: Double = 0.0,
    @SerialName("purchase_currency") val purchaseCurrency: String = "",
    @SerialName("price_estimated") val priceEstimated: Boolean = false,
)

@Serializable
public data class FinanceOverviewResponsePiecesFigsEntryOwnersEntry(
    @SerialName("id") val id: Int,
    @SerialName("username") val username: String,
)

@Serializable
public data class FinanceOverviewResponsePiecesPartsEntry(
    @SerialName("id") val id: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("user_id") val userId: Int?,
    @SerialName("owners") val owners: List<FinanceOverviewResponsePiecesPartsEntryOwnersEntry> = emptyList(),
    @SerialName("part_number") val partNumber: String,
    @SerialName("bl_part_number") val blPartNumber: String?,
    @SerialName("part_name") val partName: String?,
    @SerialName("color_id") val colorId: Int,
    @SerialName("color_name") val colorName: String?,
    @SerialName("color_hex") val colorHex: String?,
    @SerialName("unit_price") val unitPrice: Double?,
    @SerialName("pending") val pending: Boolean = false,
    @SerialName("from_cache") val fromCache: Boolean = false,
    @SerialName("max_price") val maxPrice: Double? = null,
    @SerialName("min_price") val minPrice: Double? = null,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @Deprecated("deprecated, dropped with API version 3; use avg_price instead", level = DeprecationLevel.ERROR)
    @SerialName("qty_avg_price") val qtyAvgPrice: Double? = null,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @Deprecated("deprecated, dropped with API version 3; use value_total instead", level = DeprecationLevel.ERROR)
    @SerialName("display_value") val displayValue: String? = null,
    @Deprecated("deprecated, dropped with API version 3; use value_total instead", level = DeprecationLevel.ERROR)
    @SerialName("total_value") val totalValue: String? = null,
    @SerialName("value_total") val valueTotal: Double?,
    @SerialName("acquisitions") val acquisitions: List<FinanceOverviewResponsePiecesPartsEntryAcquisitionsEntry>,
)

@Serializable
public data class FinanceOverviewResponsePiecesPartsEntryAcquisitionsEntry(
    @SerialName("id") val id: Int,
    @SerialName("condition") val condition: String,
    @SerialName("quantity") val quantity: Int,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("total_avg") val totalAvg: String?,
    @SerialName("value_total") val valueTotal: Double?,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("created_at") val createdAt: String?,
    @SerialName("original_purchase_price") val originalPurchasePrice: Double = 0.0,
    @SerialName("original_purchase_total") val originalPurchaseTotal: Double = 0.0,
    @SerialName("purchase_currency") val purchaseCurrency: String = "",
    @SerialName("price_estimated") val priceEstimated: Boolean = false,
)

@Serializable
public data class FinanceOverviewResponsePiecesPartsEntryOwnersEntry(
    @SerialName("id") val id: Int,
    @SerialName("username") val username: String,
)

@Serializable
public data class OverviewCards(
    @SerialName("cost_basis") val costBasis: Double?,
    @SerialName("market_value") val marketValue: Double,
    @SerialName("pnl_amount") val pnlAmount: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("total_paid") val totalPaid: Double,
    @SerialName("total_market_value") val totalMarketValue: Double,
    @SerialName("cost_partial") val costPartial: Boolean,
    @SerialName("value_partial") val valuePartial: Boolean,
)

@Serializable
public data class OverviewExcluded(
    @SerialName("without_market_price_cost") val withoutMarketPriceCost: Double,
    @SerialName("without_purchase_price_value") val withoutPurchasePriceValue: Double,
)

@Serializable
public data class OverviewSection(
    @SerialName("purchase") val purchase: Double,
    @SerialName("value") val value: Double,
)

@Serializable
public data class OverviewSections(
    @SerialName("sets") val sets: OverviewSection,
    @SerialName("parts") val parts: OverviewSection,
    @SerialName("figs") val figs: OverviewSection,
)

@Serializable
public data class PartsValuationResponse(
    @SerialName("converted_purchase_prices") val convertedPurchasePrices: Int,
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("next_cursor") val nextCursor: String? = null,
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("parts") val parts: List<PartValuationItem>,
    @Deprecated("deprecated, dropped with API version 3; use value_total instead", level = DeprecationLevel.ERROR)
    @SerialName("total_value") val totalValue: String? = null,
    @SerialName("value_total") val valueTotal: Double,
    @SerialName("prices_pending") val pricesPending: Int,
    @SerialName("foreign_currency_purchases") val foreignCurrencyPurchases: Int,
)

@Serializable
public data class PnlResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("next_cursor") val nextCursor: String? = null,
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("totals") val totals: PnlTotals,
    @SerialName("sets") val sets: List<PnlSetRow>,
)

@Serializable
public data class PnlSetRow(
    @SerialName("added_at") val addedAt: String?,
    @SerialName("condition") val condition: String,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("name") val name: String?,
    @SerialName("pnl_abs") val pnlAbs: String?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("year") val year: Int?,
    @SerialName("set_number") val setNumber: String,
    @SerialName("quantity") val quantity: Int,
    @SerialName("current_price") val currentPrice: Double?,
    @SerialName("baseline_price") val baselinePrice: Double?,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @Deprecated("deprecated, dropped with API version 3; use baseline_pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("baseline_pnl_pct") val baselinePnlPct: String? = null,
    @SerialName("pnl_amount") val pnlAmount: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("baseline_pnl_percent") val baselinePnlPercent: Double?,
    @SerialName("tile_price") val tilePrice: Double?,
    @SerialName("tile_pnl_pct") val tilePnlPct: Double?,
    @SerialName("tile_source") val tileSource: String?,
    @SerialName("tile_value_total") val tileValueTotal: Double?,
)

@Serializable
public data class PnlTotals(
    @SerialName("converted_purchase_prices") val convertedPurchasePrices: Int,
    @SerialName("pnl_current") val pnlCurrent: String,
    @SerialName("pnl_purchase") val pnlPurchase: String,
    @SerialName("purchase") val purchase: String,
    @SerialName("current") val current: String,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("foreign_currency_purchases") val foreignCurrencyPurchases: Int,
    @SerialName("sets_purchase") val setsPurchase: String,
    @SerialName("parts_purchase") val partsPurchase: String,
    @SerialName("figs_purchase") val figsPurchase: String,
    @SerialName("grand_total") val grandTotal: String,
    @SerialName("positions") val positions: Int? = null,
    @SerialName("positions_valued") val positionsValued: Int? = null,
    @SerialName("positions_without_market_price") val positionsWithoutMarketPrice: Int? = null,
    @SerialName("positions_without_purchase_price") val positionsWithoutPurchasePrice: Int? = null,
    @SerialName("baseline_cost") val baselineCost: String? = null,
    @SerialName("baseline_market_value") val baselineMarketValue: String? = null,
    @SerialName("baseline_pnl_amount") val baselinePnlAmount: String? = null,
    @SerialName("cost_without_market_price") val costWithoutMarketPrice: String? = null,
    @SerialName("market_value_without_purchase_price") val marketValueWithoutPurchasePrice: String? = null,
)

@Serializable
public data class PriceByCondition(
    @SerialName("N") val new: ConditionValuation? = null,
    @SerialName("U") val used: ConditionValuation? = null,
)

@Serializable
public data class PriceHistoryResponse(
    @SerialName("condition") val condition: String? = null,
    @SerialName("current") val current: PriceHistoryResponseCurrent? = null,
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String = "",
    @SerialName("bricklink_access") val bricklinkAccess: Boolean = false,
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("history_new") val historyNew: List<PriceHistoryPoint>,
    @SerialName("history_used") val historyUsed: List<PriceHistoryPoint>,
    @SerialName("by_condition") val byCondition: PriceByCondition,
    @SerialName("chart") val chart: PriceChartData,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("pnl_percent") val pnlPercent: Double? = null,
    @SerialName("purchase_price") val purchasePrice: Double? = null,
)

@Serializable
public data class PriceHistoryResponseCurrent(
    @SerialName("N") val n: PriceNow?,
    @SerialName("U") val u: PriceNow?,
)

@Serializable
public data class PriceNow(
    @SerialName("condition") val condition: String,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("qty_avg_price") val qtyAvgPrice: Double?,
    @SerialName("min_price") val minPrice: Double?,
    @SerialName("max_price") val maxPrice: Double?,
    @SerialName("fetched_at") val fetchedAt: String,
)

@Serializable
public data class SetPriceResponse(
    @SerialName("from_cache") val fromCache: Boolean = false,
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String,
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("min_price") val minPrice: Double?,
    @SerialName("max_price") val maxPrice: Double?,
    @SerialName("qty_avg_price") val qtyAvgPrice: Double?,
    @SerialName("pnl_amount") val pnlAmount: Double?,
    @SerialName("no_price") val noPrice: Boolean,
    @SerialName("error") val error: String = "",
)

@Serializable
public data class StatsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("stats") val stats: DashboardStats?,
)

@Serializable
public data class Totals(
    @SerialName("min") val min: String,
    @SerialName("avg") val avg: String,
    @SerialName("max") val max: String,
    @SerialName("qty_avg") val qtyAvg: String,
)

@Serializable
public data class ValuationAcquisition(
    @SerialName("id") val id: Int,
    @SerialName("condition") val condition: Condition,
    @SerialName("quantity") val quantity: Int,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("total_avg") val totalAvg: String?,
    @SerialName("value_total") val valueTotal: Double?,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("created_at") val createdAt: String?,
    @SerialName("original_purchase_price") val originalPurchasePrice: Double = 0.0,
    @SerialName("original_purchase_total") val originalPurchaseTotal: Double = 0.0,
    @SerialName("purchase_currency") val purchaseCurrency: String = "",
    @SerialName("price_estimated") val priceEstimated: Boolean = false,
)

@Serializable
public data class ValuationResponse(
    @SerialName("converted_purchase_prices") val convertedPurchasePrices: Int,
    @SerialName("guide_type") val guideType: String,
    @SerialName("ttl_hours") val ttlHours: String,
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("next_cursor") val nextCursor: String? = null,
    @Deprecated("deprecated, dropped with API version 3; use value_total instead", level = DeprecationLevel.ERROR)
    @SerialName("total_value") val totalValue: String? = null,
    @SerialName("value_total") val valueTotal: Double,
    @SerialName("prices_pending") val pricesPending: Int,
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("condition") val condition: Condition,
    @SerialName("cache_ttl_hours") val cacheTtlHours: Int,
    @SerialName("foreign_currency_purchases") val foreignCurrencyPurchases: Int,
    @SerialName("sets") val sets: List<ValuationSet>,
    @SerialName("totals") val totals: Totals,
)

@Serializable
public data class ValuationSet(
    @SerialName("bl_unknown") val blUnknown: Boolean,
    @SerialName("condition") val condition: String,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("error_code") val errorCode: String? = null,
    @Deprecated("deprecated, dropped with API version 3; use pnl_percent instead", level = DeprecationLevel.ERROR)
    @SerialName("pnl_pct") val pnlPct: String? = null,
    @SerialName("user_id") val userId: Int,
    @SerialName("set_number") val setNumber: String,
    @SerialName("added_at") val addedAt: String?,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("min_price") val minPrice: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("max_price") val maxPrice: Double?,
    @SerialName("qty_avg_price") val qtyAvgPrice: Double?,
    @SerialName("total_qty_avg") val totalQtyAvg: String?,
    @SerialName("price_pending") val pricePending: Boolean,
    @SerialName("total_avg") val totalAvg: String?,
    @SerialName("value_total") val valueTotal: Double,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("from_cache") val fromCache: Boolean,
    @SerialName("is_fallback") val isFallback: Boolean,
    @SerialName("condition_used") val conditionUsed: Condition? = null,
    @SerialName("no_price") val noPrice: Boolean,
    @SerialName("acquisitions") val acquisitions: List<ValuationAcquisition>,
    @SerialName("mixed") val mixed: Boolean,
    @SerialName("owners") val owners: List<AccountName> = emptyList(),
    @SerialName("error") val error: String? = null,
)
