// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")
@file:OptIn(ExperimentalSerializationApi::class)

package ch.brickinventoryapp.contract

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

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
public data class GuestMinifig(
    @SerialName("fig_number") val figNumber: String,
    @SerialName("fig_name") val figName: String?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("condition") val condition: String?,
    @SerialName("image") val image: String?,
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
public data class GuestPriceHistoryResponse(
    @SerialName("success") val success: Boolean,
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
)

@Serializable
public data class GuestSetResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("currency") val currency: String,
    @SerialName("set") val set: GuestSet,
    @SerialName("instructions") val instructions: List<GuestInstruction>,
)

@Serializable
public data class GuestSetsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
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
)

@Serializable
public data class GuestShareResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("share") val share: GuestShare,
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
)

@Serializable
public data class GuestWantedDetailResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("currency") val currency: String,
    @SerialName("history_new") val historyNew: List<PriceHistoryPoint>,
    @SerialName("history_used") val historyUsed: List<PriceHistoryPoint>,
    @SerialName("by_condition") val byCondition: GuestWantedDetailResponseByCondition,
    @SerialName("chart") val chart: PriceChartData,
    @SerialName("items") val items: List<GuestWanted>,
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
public data class GuestWantedResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("currency") val currency: String,
    @SerialName("items") val items: List<GuestWanted>,
)

@Serializable
public data class POSTApiV2ShareLogout(
    @SerialName("success") val success: Boolean,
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
    @SerialName("shares") val shares: List<Share>,
)
