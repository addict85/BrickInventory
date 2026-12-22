// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")
@file:OptIn(ExperimentalSerializationApi::class)

package ch.brickinventoryapp.contract

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable
public data class GuestAcquisition(
    @SerialName("created_at") val createdAt: String?,
    @SerialName("condition") val condition: String,
    @SerialName("quantity") val quantity: Int,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("currency") val currency: String?,
    @SerialName("price_estimated") val priceEstimated: Boolean,
)

@Serializable
public data class GuestAcquisitionsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("acquisitions") val acquisitions: List<GuestAcquisition>,
)

@Serializable
public data class GuestCatalogFacts(
    @SerialName("theme_name") val themeName: String?,
    @SerialName("num_parts") val numParts: Int?,
    @SerialName("minifigs") val minifigs: Int?,
    @SerialName("bricklink_url") val bricklinkUrl: String?,
    @SerialName("price_comparison_url") val priceComparisonUrl: String?,
)

@Serializable
public enum class GuestClient {
    @SerialName("web") WEB,
    @SerialName("app") APP,
}

@Serializable
public data class GuestComponent(
    @SerialName("number") val number: String,
    @SerialName("name") val name: String?,
    @SerialName("color_id") val colorId: Int?,
    @SerialName("color_name") val colorName: String?,
    @SerialName("color_hex") val colorHex: String?,
    @SerialName("category_name") val categoryName: String?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image") val image: String?,
    @SerialName("total_quantity") val totalQuantity: Int = 0,
    @SerialName("is_spare") val isSpare: Boolean = false,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
)

@Serializable
public data class GuestComponentResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("item") val item: GuestComponent,
    @SerialName("sets") val sets: List<GuestComponentResponseSetsEntry>,
)

@Serializable
public data class GuestComponentResponseSetsEntry(
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image") val image: String?,
    @SerialName("set_name") val setName: String? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
)

@Serializable
public data class GuestFinanceOverviewResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("as_of") val asOf: String,
    @SerialName("currency") val currency: String,
    @SerialName("prices_oldest_at") val pricesOldestAt: String?,
    @SerialName("cards") val cards: GuestFinanceOverviewResponseCards,
    @SerialName("positions") val positions: OverviewPositions,
    @SerialName("excluded") val excluded: GuestFinanceOverviewResponseExcluded,
    @SerialName("sections") val sections: GuestFinanceOverviewResponseSections,
    @SerialName("price_range") val priceRange: OverviewPriceRange?,
    @SerialName("day_change") val dayChange: OverviewDayChange?,
    @SerialName("chart") val chart: OverviewChart,
    @SerialName("pieces") val pieces: GuestFinanceOverviewResponsePieces? = null,
)

@Serializable
public data class GuestFinanceOverviewResponseCards(
    @SerialName("cost_basis") val costBasis: Double?,
    @SerialName("market_value") val marketValue: Double,
    @SerialName("pnl_amount") val pnlAmount: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("total_paid") val totalPaid: Double?,
    @SerialName("total_market_value") val totalMarketValue: Double,
    @SerialName("cost_partial") val costPartial: Boolean,
    @SerialName("value_partial") val valuePartial: Boolean,
)

@Serializable
public data class GuestFinanceOverviewResponseExcluded(
    @SerialName("without_market_price_cost") val withoutMarketPriceCost: Double?,
    @SerialName("without_purchase_price_value") val withoutPurchasePriceValue: Double,
)

@Serializable
public data class GuestFinanceOverviewResponsePieces(
    @SerialName("parts") val parts: List<GuestFinanceOverviewResponsePiecesPartsEntry>,
    @SerialName("figs") val figs: List<GuestFinanceOverviewResponsePiecesFigsEntry>,
)

@Serializable
public data class GuestFinanceOverviewResponsePiecesFigsEntry(
    @SerialName("id") val id: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("user_id") val userId: Int?,
    @SerialName("owners") val owners: List<GuestFinanceOverviewResponsePiecesFigsEntryOwnersEntry> = emptyList(),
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
    @SerialName("acquisitions") val acquisitions: List<GuestFinanceOverviewResponsePiecesFigsEntryAcquisitionsEntry>,
)

@Serializable
public data class GuestFinanceOverviewResponsePiecesFigsEntryAcquisitionsEntry(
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
public data class GuestFinanceOverviewResponsePiecesFigsEntryOwnersEntry(
    @SerialName("id") val id: Int,
    @SerialName("username") val username: String,
)

@Serializable
public data class GuestFinanceOverviewResponsePiecesPartsEntry(
    @SerialName("id") val id: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("user_id") val userId: Int?,
    @SerialName("owners") val owners: List<GuestFinanceOverviewResponsePiecesPartsEntryOwnersEntry> = emptyList(),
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
    @SerialName("acquisitions") val acquisitions: List<GuestFinanceOverviewResponsePiecesPartsEntryAcquisitionsEntry>,
)

@Serializable
public data class GuestFinanceOverviewResponsePiecesPartsEntryAcquisitionsEntry(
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
public data class GuestFinanceOverviewResponsePiecesPartsEntryOwnersEntry(
    @SerialName("id") val id: Int,
    @SerialName("username") val username: String,
)

@Serializable
public data class GuestFinanceOverviewResponseSections(
    @SerialName("sets") val sets: GuestFinanceOverviewResponseSectionsSets,
    @SerialName("parts") val parts: GuestFinanceOverviewResponseSectionsParts,
    @SerialName("figs") val figs: GuestFinanceOverviewResponseSectionsFigs,
)

@Serializable
public data class GuestFinanceOverviewResponseSectionsFigs(
    @SerialName("purchase") val purchase: Double?,
    @SerialName("value") val value: Double,
)

@Serializable
public data class GuestFinanceOverviewResponseSectionsParts(
    @SerialName("purchase") val purchase: Double?,
    @SerialName("value") val value: Double,
)

@Serializable
public data class GuestFinanceOverviewResponseSectionsSets(
    @SerialName("purchase") val purchase: Double?,
    @SerialName("value") val value: Double,
)

@Serializable
public data class GuestFinancesResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("currency") val currency: String,
    @SerialName("as_of") val asOf: String,
    @SerialName("market_value") val marketValue: Double,
    @SerialName("cost_basis") val costBasis: Double?,
    @SerialName("pnl_amount") val pnlAmount: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("history") val history: List<GuestFinancesResponseHistoryEntry>,
    @SerialName("chart") val chart: OverviewChart,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("sets") val sets: List<GuestValuedSet>,
)

@Serializable
public data class GuestFinancesResponseHistoryEntry(
    @SerialName("date") val date: String,
    @SerialName("value") val value: Double,
)

@Serializable
public data class GuestInstruction(
    @SerialName("id") val id: Int,
    @SerialName("description") val description: String?,
    @SerialName("url") val url: String,
    @SerialName("has_file") val hasFile: Boolean,
    @SerialName("manual") val manual: Boolean,
)

@Serializable
public data class GuestManualMinifig(
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("acq_count") val acqCount: Int?,
    @SerialName("used_count") val usedCount: Int?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("unit_price") val unitPrice: Double?,
    @SerialName("avg_purchase_price") val avgPurchasePrice: Double?,
    @SerialName("fig_number") val figNumber: String,
    @SerialName("bl_fig_number") val blFigNumber: String?,
    @SerialName("fig_name") val figName: String?,
)

@Serializable
public data class GuestManualMinifigsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("figs") val figs: List<GuestManualMinifig>,
)

@Serializable
public data class GuestManualPart(
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("acq_count") val acqCount: Int?,
    @SerialName("used_count") val usedCount: Int?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("unit_price") val unitPrice: Double?,
    @SerialName("avg_purchase_price") val avgPurchasePrice: Double?,
    @SerialName("part_number") val partNumber: String,
    @SerialName("bl_part_number") val blPartNumber: String?,
    @SerialName("part_name") val partName: String?,
    @SerialName("color_id") val colorId: Int,
    @SerialName("color_name") val colorName: String?,
    @SerialName("color_hex") val colorHex: String?,
    @SerialName("category_name") val categoryName: String?,
    @SerialName("created_at") val createdAt: String?,
)

@Serializable
public data class GuestManualPartsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("parts") val parts: List<GuestManualPart>,
)

@Serializable
public data class GuestMinifig(
    @SerialName("fig_number") val figNumber: String,
    @SerialName("fig_name") val figName: String?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("image") val image: String?,
    @SerialName("total_quantity") val totalQuantity: Int? = null,
    @SerialName("conditions") val conditions: List<String> = emptyList(),
    @SerialName("source") val source: String = "",
    @SerialName("set_number") val setNumber: String? = null,
    @SerialName("in_sets") val inSets: String? = null,
    @SerialName("set_added_at") val setAddedAt: String? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
)

@Serializable
public data class GuestMinifigStatsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("stats") val stats: GuestMinifigStatsResponseStats,
)

@Serializable
public data class GuestMinifigStatsResponseStats(
    @SerialName("types") val types: Int,
    @SerialName("total_quantity") val totalQuantity: Int,
    @SerialName("manual") val manual: Int,
)

@Serializable
public data class GuestMinifigsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("figs") val figs: List<GuestMinifig>,
)

@Serializable
public data class GuestPart(
    @SerialName("part_number") val partNumber: String,
    @SerialName("part_name") val partName: String?,
    @SerialName("color_id") val colorId: Int,
    @SerialName("color_name") val colorName: String?,
    @SerialName("color_hex") val colorHex: String?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image") val image: String?,
    @SerialName("bl_part_number") val blPartNumber: String? = null,
    @SerialName("total_quantity") val totalQuantity: Int = 0,
    @SerialName("is_spare") val isSpare: Boolean = false,
    @SerialName("condition") val condition: String? = null,
    @SerialName("category_name") val categoryName: String? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("in_sets") val inSets: String? = null,
    @SerialName("category_label") val categoryLabel: String? = null,
)

@Serializable
public data class GuestPartCategoriesResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("categories") val categories: List<GuestPartCategoriesResponseCategoriesEntry>,
)

@Serializable
public data class GuestPartCategoriesResponseCategoriesEntry(
    @SerialName("category_name") val categoryName: String?,
    @SerialName("label") val label: String?,
    @SerialName("unique_parts") val uniqueParts: Int,
    @SerialName("total_quantity") val totalQuantity: Int,
)

@Serializable
public data class GuestPartColorsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("colors") val colors: List<GuestPartColorsResponseColorsEntry>,
)

@Serializable
public data class GuestPartColorsResponseColorsEntry(
    @SerialName("color_name") val colorName: String?,
    @SerialName("color_hex") val colorHex: String?,
    @SerialName("unique_parts") val uniqueParts: Int,
    @SerialName("total_quantity") val totalQuantity: Int,
)

@Serializable
public data class GuestPartsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("parts") val parts: List<GuestPart>,
)

@Serializable
public data class GuestPartsStatsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("stats") val stats: GuestPartsStatsResponseStats,
)

@Serializable
public data class GuestPartsStatsResponseStats(
    @SerialName("unique_parts") val uniqueParts: Int,
    @SerialName("unique_colors") val uniqueColors: Int,
    @SerialName("total_parts") val totalParts: Int,
    @SerialName("manual_parts") val manualParts: Int,
)

@Serializable
public data class GuestPriceHistoryResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String = "",
    @SerialName("current") val current: GuestPriceHistoryResponseCurrent? = null,
    @SerialName("currency") val currency: String,
    @SerialName("history_new") val historyNew: List<PriceHistoryPoint>,
    @SerialName("history_used") val historyUsed: List<PriceHistoryPoint>,
    @SerialName("by_condition") val byCondition: GuestPriceHistoryResponseByCondition,
    @SerialName("chart") val chart: PriceChartData,
)

@Serializable
public data class GuestPriceHistoryResponseByCondition(
    @SerialName("N") val n: GuestPriceHistoryResponseByConditionN? = null,
    @SerialName("U") val u: GuestPriceHistoryResponseByConditionU? = null,
)

@Serializable
public data class GuestPriceHistoryResponseByConditionN(
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
)

@Serializable
public data class GuestPriceHistoryResponseByConditionU(
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
)

@Serializable
public data class GuestPriceHistoryResponseCurrent(
    @SerialName("N") val n: GuestPriceNow?,
    @SerialName("U") val u: GuestPriceNow?,
)

@Serializable
public data class GuestPriceNow(
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("qty_avg_price") val qtyAvgPrice: Double?,
)

@Serializable
public data class GuestSet(
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("theme") val theme: String?,
    @SerialName("pieces") val pieces: Int?,
    @SerialName("minifigs") val minifigs: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("image") val image: String?,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("added_at") val addedAt: String? = null,
    @SerialName("acq_count") val acqCount: Int = 0,
    @SerialName("used_count") val usedCount: Int = 0,
    @SerialName("last_purchase") val lastPurchase: String? = null,
    @SerialName("avg_purchase_price") val avgPurchasePrice: Double? = null,
    @SerialName("max_purchase_price") val maxPurchasePrice: Double? = null,
    @SerialName("purchase_total") val purchaseTotal: Double? = null,
    @SerialName("purchase_price_estimated") val purchasePriceEstimated: Boolean? = null,
    @SerialName("instructions") val instructions: List<Instruction> = emptyList(),
    @SerialName("tile_price") val tilePrice: Double? = null,
    @SerialName("tile_pnl_pct") val tilePnlPct: Double? = null,
    @SerialName("tile_source") val tileSource: String? = null,
    @SerialName("tile_value_total") val tileValueTotal: Double? = null,
)

@Serializable
public data class GuestSetResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("currency") val currency: String,
    @SerialName("set") val set: GuestSet,
    @SerialName("instructions") val instructions: List<GuestInstruction>,
    @SerialName("pnl_amount") val pnlAmount: Double? = null,
)

@Serializable
public data class GuestSetsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("count") val count: Int = 0,
    @SerialName("currency") val currency: String,
    @SerialName("themes") val themes: List<String>,
    @SerialName("sets") val sets: List<GuestSet>,
)

@Serializable
public data class GuestShare(
    @SerialName("owner_name") val ownerName: String,
    @SerialName("views") val views: List<ShareView>,
    @SerialName("show_purchase_prices") val showPurchasePrices: Boolean,
    @SerialName("expires_at") val expiresAt: String,
    @SerialName("currency") val currency: String = "",
)

@Serializable
public data class GuestShareResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("share") val share: GuestShare,
)

@Serializable
public data class GuestStatsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("stats") val stats: GuestStatsResponseStats,
)

@Serializable
public data class GuestStatsResponseStats(
    @SerialName("currency") val currency: String,
    @SerialName("total_sets") val totalSets: Int,
    @SerialName("total_quantity") val totalQuantity: Int,
    @SerialName("total_pieces") val totalPieces: Int,
    @SerialName("total_instructions") val totalInstructions: Int,
    @SerialName("total_parts") val totalParts: Int,
    @SerialName("set_parts") val setParts: Int,
    @SerialName("manual_parts") val manualParts: Int,
    @SerialName("total_minifigs") val totalMinifigs: Int,
)

@Serializable
public data class GuestValuationAcquisition(
    @SerialName("condition") val condition: String,
    @SerialName("quantity") val quantity: Int,
    @SerialName("created_at") val createdAt: String?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("value_total") val valueTotal: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("price_estimated") val priceEstimated: Boolean,
)

@Serializable
public data class GuestValuationMinifig(
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("value_total") val valueTotal: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("acquisitions") val acquisitions: List<GuestValuationAcquisition>,
    @SerialName("fig_number") val figNumber: String,
    @SerialName("bl_fig_number") val blFigNumber: String?,
    @SerialName("fig_name") val figName: String?,
    @SerialName("estimated_from_parts") val estimatedFromParts: Boolean?,
    @SerialName("coverage") val coverage: Double?,
)

@Serializable
public data class GuestValuationMinifigsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("currency") val currency: String,
    @SerialName("value_total") val valueTotal: Double,
    @SerialName("figs") val figs: List<GuestValuationMinifig>,
)

@Serializable
public data class GuestValuationPart(
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("value_total") val valueTotal: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("acquisitions") val acquisitions: List<GuestValuationAcquisition>,
    @SerialName("part_number") val partNumber: String,
    @SerialName("bl_part_number") val blPartNumber: String?,
    @SerialName("part_name") val partName: String?,
    @SerialName("color_id") val colorId: Int,
    @SerialName("color_name") val colorName: String?,
    @SerialName("color_hex") val colorHex: String?,
)

@Serializable
public data class GuestValuationPartsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("currency") val currency: String,
    @SerialName("value_total") val valueTotal: Double,
    @SerialName("parts") val parts: List<GuestValuationPart>,
)

@Serializable
public data class GuestValuationSet(
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("conditions") val conditions: List<String>,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("avg_price") val avgPrice: Double?,
    @SerialName("value_total") val valueTotal: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
    @SerialName("acquisitions") val acquisitions: List<GuestValuationAcquisition>,
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("added_at") val addedAt: String?,
    @SerialName("min_price") val minPrice: Double?,
    @SerialName("max_price") val maxPrice: Double?,
    @SerialName("qty_avg_price") val qtyAvgPrice: Double?,
    @SerialName("no_price") val noPrice: Boolean,
    @SerialName("bl_unknown") val blUnknown: Boolean,
    @SerialName("price_pending") val pricePending: Boolean,
    @SerialName("error") val error: String?,
    @SerialName("error_code") val errorCode: String?,
)

@Serializable
public data class GuestValuationSetsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("currency") val currency: String,
    @SerialName("value_total") val valueTotal: Double,
    @SerialName("sets") val sets: List<GuestValuationSet>,
)

@Serializable
public data class GuestValuedSet(
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String,
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("value_total") val valueTotal: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("image") val image: String?,
)

@Serializable
public data class GuestWanted(
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("pieces") val pieces: Int?,
    @SerialName("condition") val condition: String,
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("image") val image: String?,
    @SerialName("num_parts") val numParts: Int? = null,
    @SerialName("theme_id") val themeId: Int? = null,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("currency") val currency: String = "",
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("owned") val owned: Boolean = false,
    @SerialName("price_comparison_url") val priceComparisonUrl: String? = null,
)

@Serializable
public data class GuestWantedDetailResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String = "",
    @SerialName("current") val current: GuestWantedDetailResponseCurrent? = null,
    @SerialName("currency") val currency: String,
    @SerialName("history_new") val historyNew: List<PriceHistoryPoint>,
    @SerialName("history_used") val historyUsed: List<PriceHistoryPoint>,
    @SerialName("by_condition") val byCondition: GuestWantedDetailResponseByCondition,
    @SerialName("chart") val chart: PriceChartData,
    @SerialName("items") val items: List<GuestWanted>,
    @SerialName("catalog") val catalog: GuestCatalogFacts? = null,
)

@Serializable
public data class GuestWantedDetailResponseByCondition(
    @SerialName("N") val n: GuestWantedDetailResponseByConditionN? = null,
    @SerialName("U") val u: GuestWantedDetailResponseByConditionU? = null,
)

@Serializable
public data class GuestWantedDetailResponseByConditionN(
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
)

@Serializable
public data class GuestWantedDetailResponseByConditionU(
    @SerialName("market_price") val marketPrice: Double?,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("pnl_percent") val pnlPercent: Double?,
)

@Serializable
public data class GuestWantedDetailResponseCurrent(
    @SerialName("N") val n: GuestPriceNow?,
    @SerialName("U") val u: GuestPriceNow?,
)

@Serializable
public data class GuestWantedResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("currency") val currency: String,
    @SerialName("items") val items: List<GuestWanted>,
    @SerialName("item") val item: List<GuestWanted> = emptyList(),
)

@Serializable
public data class Share(
    @SerialName("id") val id: Int,
    @SerialName("email") val email: String,
    @SerialName("invitee_name") val inviteeName: String,
    @SerialName("owner_name") val ownerName: String,
    @SerialName("views") val views: List<ShareView>,
    @SerialName("show_purchase_prices") val showPurchasePrices: Boolean,
    @SerialName("language") val language: String,
    @SerialName("created_at") val createdAt: String,
    @SerialName("expires_at") val expiresAt: String,
    @SerialName("revoked_at") val revokedAt: String?,
    @SerialName("last_opened_at") val lastOpenedAt: String?,
    @SerialName("status") val status: ShareStatus,
    @SerialName("devices") val devices: Int,
    @SerialName("unbound_devices") val unboundDevices: Int = 0,
    @SerialName("recent") val recent: List<ShareAccess>,
)

@Serializable
public data class ShareAccess(
    @SerialName("occurred_at") val occurredAt: String,
    @SerialName("event") val event: String,
    @SerialName("client") val client: GuestClient,
)

@Serializable
public data class ShareCodeSent(
    @SerialName("success") val success: Boolean,
    @SerialName("sent") val sent: Boolean,
)

@Serializable
public data class ShareConfirmRequest(
    @SerialName("token") val token: String,
    @SerialName("code") val code: String,
    @SerialName("client") @EncodeDefault(EncodeDefault.Mode.NEVER) val client: String? = null,
    @SerialName("request_key") @EncodeDefault(EncodeDefault.Mode.NEVER) val requestKey: String? = null,
)

@Serializable
public data class ShareConfirmed(
    @SerialName("success") val success: Boolean,
    @SerialName("share") val share: GuestShare,
    @SerialName("guest_token") val guestToken: String = "",
)

@Serializable
public data class ShareExtendRequest(
    @SerialName("valid_days") @EncodeDefault(EncodeDefault.Mode.NEVER) val validDays: Int? = null,
    @SerialName("password") @EncodeDefault(EncodeDefault.Mode.NEVER) val password: String? = null,
    @SerialName("code") @EncodeDefault(EncodeDefault.Mode.NEVER) val code: String? = null,
    @SerialName("passkey") @EncodeDefault(EncodeDefault.Mode.NEVER) val passkey: JsonObject? = null,
)

@Serializable
public data class ShareHandoff(
    @SerialName("success") val success: Boolean,
    @SerialName("handoff") val handoff: String,
    @SerialName("expires_in") val expiresIn: Int,
)

@Serializable
public data class ShareHandoffRedeemRequest(
    @SerialName("handoff") val handoff: String,
)

@Serializable
public data class ShareHandoffRedeemed(
    @SerialName("success") val success: Boolean,
    @SerialName("token") val token: String,
)

@Serializable
public data class ShareInviteRequest(
    @SerialName("email") val email: String,
    @SerialName("invitee_name") val inviteeName: String,
    @SerialName("owner_name") @EncodeDefault(EncodeDefault.Mode.NEVER) val ownerName: String? = null,
    @SerialName("views") val views: List<String>,
    @SerialName("show_purchase_prices") @EncodeDefault(EncodeDefault.Mode.NEVER) val showPurchasePrices: Boolean? = null,
    @SerialName("valid_days") @EncodeDefault(EncodeDefault.Mode.NEVER) val validDays: Int? = null,
    @SerialName("language") @EncodeDefault(EncodeDefault.Mode.NEVER) val language: String? = null,
    @SerialName("password") @EncodeDefault(EncodeDefault.Mode.NEVER) val password: String? = null,
    @SerialName("code") @EncodeDefault(EncodeDefault.Mode.NEVER) val code: String? = null,
    @SerialName("passkey") @EncodeDefault(EncodeDefault.Mode.NEVER) val passkey: JsonObject? = null,
)

@Serializable
public data class ShareLogoutResponse(
    @SerialName("success") val success: Boolean,
)

@Serializable
public data class ShareOpenRequest(
    @SerialName("token") val token: String,
    @SerialName("client") @EncodeDefault(EncodeDefault.Mode.NEVER) val client: String? = null,
)

@Serializable
public data class ShareResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("share") val share: Share,
)

@Serializable
public enum class ShareStatus {
    @SerialName("active") ACTIVE,
    @SerialName("expired") EXPIRED,
    @SerialName("revoked") REVOKED,
}

@Serializable
public enum class ShareView {
    @SerialName("sets") SETS,
    @SerialName("parts") PARTS,
    @SerialName("minifigs") MINIFIGS,
    @SerialName("wanted") WANTED,
    @SerialName("finances") FINANCES,
}

@Serializable
public data class SharesResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("mail_ready") val mailReady: Boolean,
    @SerialName("languages") val languages: List<String> = emptyList(),
    @SerialName("shares") val shares: List<Share>,
)
