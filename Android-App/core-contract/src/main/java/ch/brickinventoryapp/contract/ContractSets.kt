// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")
@file:OptIn(ExperimentalSerializationApi::class)

package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.RunStatus
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
public data class AddSetRequest(
    @SerialName("set_number") val setNumber: String,
    @SerialName("quantity") val quantity: Int = 1,
    @SerialName("purchase_price") val purchasePrice: Double? = null,
    @SerialName("condition") val condition: Condition? = null,
    @SerialName("owner_user_id") val ownerUserId: Int? = null,
    @SerialName("storage") val storage: String? = null,
    @SerialName("currency") @EncodeDefault(EncodeDefault.Mode.NEVER) val currency: String? = null,
    @SerialName("date") @EncodeDefault(EncodeDefault.Mode.NEVER) val date: String? = null,
)

@Serializable
public data class AddSetResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("action") val action: String,
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String? = null,
    @SerialName("catalog_pending") val catalogPending: Boolean = false,
    @SerialName("supplement") val supplement: String? = null,
    @SerialName("owner_user_id") val ownerUserId: Int = 0,
    @SerialName("is_self") val isSelf: Boolean = false,
)

@Serializable
public data class BarcodeResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("pieces") val pieces: Int?,
    @SerialName("theme") val theme: String?,
    @SerialName("minifigs") val minifigs: Int?,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("source") val source: String?,
    @SerialName("uncertain") val uncertain: Boolean,
)

@Serializable
public data class InstructionFetch(
    @SerialName("success") val success: Boolean,
    @SerialName("state") val state: String,
)

@Serializable
public data class InstructionUploadedInstruction(
    @SerialName("url") val url: String,
    @SerialName("description") val description: String?,
    @SerialName("local_path") val localPath: String,
)

@Serializable
public data class InstructionsLoaded(
    @SerialName("success") val success: Boolean,
    @SerialName("count") val count: Int,
    @SerialName("instructions") val instructions: List<Instruction>,
    @SerialName("job_id") val jobId: String?,
)

@Serializable
public data class MissingPartsRequest(
    @SerialName("parts") val parts: List<MissingPartsRequestPartsEntry>,
    @SerialName("minifigs") val minifigs: List<MissingPartsRequestMinifigsEntry>,
)

@Serializable
public data class MissingPartsRequestMinifigsEntry(
    @SerialName("fig_number") val figNumber: String,
    @SerialName("quantity") val quantity: Int,
)

@Serializable
public data class MissingPartsRequestPartsEntry(
    @SerialName("part_number") val partNumber: String,
    @SerialName("color_id") val colorId: Int,
    @SerialName("quantity") val quantity: Int,
)

@Serializable
public data class MissingPartsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String,
    @SerialName("owned") val owned: Boolean,
    @SerialName("missing_total") val missingTotal: Int,
    @SerialName("parts") val parts: List<MissingPartsResponsePartsEntry>,
    @SerialName("minifigs") val minifigs: List<MissingPartsResponseMinifigsEntry>,
)

@Serializable
public data class MissingPartsResponseMinifigsEntry(
    @SerialName("fig_number") val figNumber: String,
    @SerialName("quantity") val quantity: Int,
)

@Serializable
public data class MissingPartsResponsePartsEntry(
    @SerialName("part_number") val partNumber: String,
    @SerialName("color_id") val colorId: Int,
    @SerialName("quantity") val quantity: Int,
)

@Serializable
public data class MoveSetRequest(
    @SerialName("from_user_id") val fromUserId: Int? = null,
    @SerialName("to_user_id") val toUserId: Int,
    @SerialName("acquisition_ids") val acquisitionIds: List<Int>? = null,
)

@Serializable
public data class MoveSetResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String,
    @SerialName("quantity") val quantity: Int,
    @SerialName("acquisitions") val acquisitions: Int,
    @SerialName("merged") val merged: Boolean,
    @SerialName("parts") val parts: Int,
    @SerialName("minifigs") val minifigs: Int,
    @SerialName("instructions") val instructions: Int,
    @SerialName("source_emptied") val sourceEmptied: Boolean,
    @SerialName("from_user_id") val fromUserId: Int,
    @SerialName("to_user_id") val toUserId: Int,
)

@Serializable
public data class PartsLoaded(
    @SerialName("success") val success: Boolean,
    @SerialName("count") val count: Int,
    @SerialName("pieces") val pieces: Int,
)

@Serializable
public data class PdfJobPart(
    @SerialName("part_number") val partNumber: String,
    @SerialName("bl_part_number") val blPartNumber: String? = null,
    @SerialName("part_name") val partName: String? = null,
    @SerialName("color_name") val colorName: String? = null,
    @SerialName("color_hex") val colorHex: String? = null,
    @SerialName("color_id") val colorId: Int? = null,
    @SerialName("quantity") val quantity: Int,
    @SerialName("is_fig") val isFig: Boolean = false,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
)

@Serializable
public data class PdfJobRequest(
    @SerialName("sets") val sets: List<PdfJobSet> = emptyList(),
    @SerialName("parts") val parts: List<PdfJobPart> = emptyList(),
)

@Serializable
public data class PdfJobResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("jobId") val jobId: String,
)

@Serializable
public data class PdfJobSet(
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String? = null,
)

@Serializable
public data class PdfJobState(
    @SerialName("success") val success: Boolean,
    @SerialName("status") val status: RunStatus,
    @SerialName("error") val error: String?,
    @SerialName("etaSeconds") val etaSeconds: Double?,
    @SerialName("missingImages") val missingImages: Int?,
)

@Serializable
public data class PendingAlertsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("alerts") val alerts: List<PriceAlert>,
    @SerialName("now") val now: String?,
)

@Serializable
public data class PriceAlert(
    @SerialName("set_number") val setNumber: String,
    @SerialName("condition") val condition: Condition,
    @SerialName("direction") val direction: AlarmDirection,
    @SerialName("threshold") val threshold: Double,
    @SerialName("currency_code") val currencyCode: CurrencyCode,
    @SerialName("triggered") val triggered: Boolean,
    @SerialName("last_triggered_at") val lastTriggeredAt: String?,
    @SerialName("last_price") val lastPrice: Double?,
    @SerialName("name") val name: String? = null,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("set_img_url") val setImgUrl: String? = null,
    @SerialName("owns") val owns: Boolean,
)

@Serializable
public data class PriceAlertRequest(
    @SerialName("direction") val direction: AlarmDirection,
    @SerialName("threshold") val threshold: Double,
    @SerialName("condition") val condition: Condition = Condition.NEW,
)

@Serializable
public data class PriceAlertResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("alert") val alert: PriceAlert? = null,
    @SerialName("removed") val removed: Int = 0,
)

@Serializable
public data class PriceAlertsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("alerts") val alerts: List<PriceAlert>,
    @SerialName("bricklink_access") val bricklinkAccess: Boolean = false,
)

@Serializable
public data class QuantityChanged(
    @SerialName("success") val success: Boolean,
    @SerialName("quantity") val quantity: Int?,
    @SerialName("trash") val trash: Int = 0,
    @SerialName("degraded") val degraded: List<String> = emptyList(),
    @SerialName("ignored") val ignored: List<String> = emptyList(),
    @SerialName("dropped") val dropped: List<QuantityChangedDroppedEntry> = emptyList(),
)

@Serializable
public data class QuantityChangedDroppedEntry(
    @SerialName("id") val id: Int,
    @SerialName("quantity") val quantity: Int,
    @SerialName("purchase_price") val purchasePrice: Double?,
    @SerialName("currency") val currency: String?,
    @SerialName("price_estimated") val priceEstimated: Boolean,
    @SerialName("condition") val condition: String,
    @SerialName("date") val date: String?,
)

@Serializable
public data class SetCsvImportStartedPreview(
    @SerialName("new_rows") val newRows: Int,
    @SerialName("increased_rows") val increasedRows: Int,
    @SerialName("errors") val errors: List<SetCsvImportStartedPreviewErrorsEntry>,
)

@Serializable
public data class SetCsvImportStartedPreviewErrorsEntry(
    @SerialName("row") val row: Int?,
    @SerialName("set_number") val setNumber: String,
    @SerialName("code") val code: String,
    @SerialName("error") val error: String,
)

@Serializable
public data class SetCsvImportUndone(
    @SerialName("success") val success: Boolean,
    @SerialName("sets_removed") val setsRemoved: Int,
    @SerialName("sets_reduced") val setsReduced: Int,
)

@Serializable
public data class SetExistsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("exists") val exists: Boolean,
    @SerialName("set_number") val setNumber: String,
    @SerialName("owner_user_id") val ownerUserId: Int? = null,
    @SerialName("is_self") val isSelf: Boolean = false,
)

@Serializable
public data class SetInfoResponse(
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("image_url") val imageUrl: String? = null,
    @SerialName("minifigs") val minifigs: Int? = null,
    @SerialName("pieces") val pieces: Int? = null,
    @SerialName("theme") val theme: String? = null,
    @SerialName("year") val year: Int? = null,
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("in_catalog") val inCatalog: Boolean,
)

@Serializable
public data class SetItem(
    @SerialName("acq_count") val acqCount: Int,
    @SerialName("last_purchase") val lastPurchase: String? = null,
    @SerialName("owner_ids") val ownerIds: List<Int> = emptyList(),
    @SerialName("id") val id: Int = 0,
    @SerialName("storage_id") val storageId: Int? = null,
    @SerialName("updated_at") val updatedAt: String? = null,
    @SerialName("user_id") val userId: Int = 0,
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("theme") val theme: String?,
    @SerialName("pieces") val pieces: Int?,
    @SerialName("minifigs") val minifigs: Int?,
    @SerialName("quantity") val quantity: Int,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("added_at") val addedAt: String?,
    @SerialName("condition") val condition: Condition?,
    @SerialName("storage") val storage: String?,
    @SerialName("conditions") val conditions: List<Condition>,
    @SerialName("owners") val owners: List<AccountName> = emptyList(),
    @SerialName("max_purchase_price") val maxPurchasePrice: Double?,
    @SerialName("avg_purchase_price") val avgPurchasePrice: Double?,
    @SerialName("purchase_price_estimated") val purchasePriceEstimated: Boolean? = null,
    @SerialName("used_count") val usedCount: Int,
    @SerialName("instructions") val instructions: List<Instruction>,
    @SerialName("bricklink") val bricklink: BrickLinkRef? = null,
    @SerialName("price_comparison_url") val priceComparisonUrl: String? = null,
    @SerialName("missing_parts") val missingParts: Int = 0,
    @SerialName("purchase_total") val purchaseTotal: Double?,
    @SerialName("tile_price") val tilePrice: Double?,
    @SerialName("tile_pnl_pct") val tilePnlPct: Double?,
    @SerialName("tile_source") val tileSource: String?,
    @SerialName("tile_value_total") val tileValueTotal: Double?,
)

@Serializable
public data class SetResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("set") val set: SetItem?,
)

@Serializable
public data class SetsChangesResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("reset") val reset: Boolean,
    @SerialName("cursor") val cursor: String?,
    @SerialName("sets") val sets: List<SetItem>,
    @SerialName("removed") val removed: List<String>,
)

@Serializable
public data class SetsResponse(
    @SerialName("success") val success: Boolean,
    @Deprecated("Rows in this response (sets.length), not the number of matching sets; deprecated, dropped with API version 3; use total for the matching sets or sets.length for this page instead", level = DeprecationLevel.ERROR)
    @SerialName("count") val count: Int? = null,
    @SerialName("sets") val sets: List<SetItem>,
    @SerialName("total") val total: Int,
    @SerialName("themes") val themes: List<String> = emptyList(),
    @SerialName("next_cursor") val nextCursor: String? = null,
    @SerialName("changes_cursor") val changesCursor: String? = null,
)

@Serializable
public data class UpdateQuantityRequest(
    @SerialName("quantity") @EncodeDefault(EncodeDefault.Mode.NEVER) val quantity: Int? = null,
    @SerialName("quantity_delta") @EncodeDefault(EncodeDefault.Mode.NEVER) val quantityDelta: Int? = null,
    @SerialName("purchase_price") @EncodeDefault(EncodeDefault.Mode.NEVER) val purchasePrice: Double? = null,
    @SerialName("condition") @EncodeDefault(EncodeDefault.Mode.NEVER) val condition: Condition? = null,
    @SerialName("owner_user_id") @EncodeDefault(EncodeDefault.Mode.NEVER) val ownerUserId: JsonElement? = null,
)
