// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")
@file:OptIn(ExperimentalSerializationApi::class)

package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.domain.Condition
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class AddMinifigRequest(
    @SerialName("fig_number") val figNumber: String,
    @SerialName("quantity") val quantity: Int = 1,
    @SerialName("condition") val condition: Condition? = null,
    @SerialName("unit_price") val unitPrice: Double? = null,
    @SerialName("fig_name") @EncodeDefault(EncodeDefault.Mode.NEVER) val figName: String? = null,
    @SerialName("image_url") @EncodeDefault(EncodeDefault.Mode.NEVER) val imageUrl: String? = null,
    @SerialName("bl_fig_number") val blFigNumber: String? = null,
    @SerialName("owner_user_id") val ownerUserId: Int? = null,
    @SerialName("storage") val storage: String? = null,
    @SerialName("acquired_at") @EncodeDefault(EncodeDefault.Mode.NEVER) val acquiredAt: String? = null,
)

@Serializable
public data class AddMinifigResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("action") val action: String,
    @SerialName("fig_number") val figNumber: String,
    @SerialName("fig_name") val figName: String? = null,
    @SerialName("price_from_condition") val priceFromCondition: Condition? = null,
)

@Serializable
public data class ManualFigsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("next_cursor") val nextCursor: String? = null,
    @SerialName("figs") val figs: List<FigValuationItem>,
    @SerialName("degraded") val degraded: List<String> = emptyList(),
)

@Serializable
public data class MinifigEditConflict(
    @SerialName("success") val success: Boolean,
    @SerialName("error") val error: String,
    @SerialName("code") val code: String,
    @SerialName("current") val current: FigValuationItem?,
)

@Serializable
public data class MinifigPartRow(
    @SerialName("part_number") val partNumber: String,
    @SerialName("bl_part_number") val blPartNumber: String,
    @SerialName("part_name") val partName: String?,
    @SerialName("color_id") val colorId: Int,
    @SerialName("color_name") val colorName: String?,
    @SerialName("color_hex") val colorHex: String?,
    @SerialName("is_spare") val isSpare: Boolean,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image_url") val imageUrl: String?,
)

@Serializable
public data class MinifigParts(
    @SerialName("success") val success: Boolean,
    @SerialName("source") val source: String,
    @SerialName("parts") val parts: List<MinifigPartRow>,
)

@Serializable
public data class MinifigStats(
    @SerialName("unique_figs") val uniqueFigs: Int,
    @SerialName("types") val types: Int,
    @SerialName("total_quantity") val totalQuantity: Int,
    @SerialName("manual") val manual: Int,
)

@Serializable
public data class MinifigStatsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("stats") val stats: MinifigStats,
)

@Serializable
public data class MinifigsChangesResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("reset") val reset: Boolean,
    @SerialName("cursor") val cursor: String?,
    @SerialName("figs") val figs: List<Minifig>,
    @SerialName("removed") val removed: List<RemovedFig>,
)

@Serializable
public data class RemovedFig(
    @SerialName("fig_key") val figKey: String,
    @SerialName("source") val source: String,
)
