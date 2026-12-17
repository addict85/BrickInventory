// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")

package ch.brickinventoryapp.contract

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class BricklinkLinks(
    @SerialName("success") val success: Boolean,
    @SerialName("links") val links: Map<String, BricklinkLinksLinksValue>,
)

@Serializable
public data class BricklinkLinksLinksValue(
    @SerialName("type") val type: String,
    @SerialName("number") val number: String,
    @SerialName("url") val url: String? = null,
    @SerialName("exact") val exact: Boolean,
    @SerialName("resolved") val resolved: Boolean,
)

@Serializable
public data class CatalogMetaResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("themes") val themes: List<CatalogTheme>,
    @SerialName("year_min") val yearMin: Int?,
    @SerialName("year_max") val yearMax: Int?,
    @SerialName("year_counts") val yearCounts: List<CatalogYearCount>,
)

@Serializable
public data class CatalogSetDetail(
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("theme_id") val themeId: Int?,
    @SerialName("theme_name") val themeName: String?,
    @SerialName("num_parts") val numParts: Int?,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String? = null,
    @SerialName("minifigs") val minifigs: Int,
    @SerialName("owned") val owned: Boolean,
    @SerialName("owned_quantity") val ownedQuantity: Int,
    @SerialName("bricklink") val bricklink: BrickLinkRef?,
    @SerialName("price_comparison_url") val priceComparisonUrl: String?,
)

@Serializable
public data class CatalogSetDetailResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("set") val set: CatalogSetDetail?,
)

@Serializable
public data class CatalogSetItem(
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("year") val year: Int?,
    @SerialName("theme_id") val themeId: Int?,
    @SerialName("theme_name") val themeName: String?,
    @SerialName("num_parts") val numParts: Int?,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("owned") val owned: Boolean,
    @SerialName("owned_quantity") val ownedQuantity: Int,
)

@Serializable
public data class CatalogSetsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("pages") val pages: Int,
    @SerialName("sets") val sets: List<CatalogSetItem>,
    @SerialName("next_cursor") val nextCursor: String? = null,
)

@Serializable
public data class CatalogTheme(
    @SerialName("id") val id: Int,
    @SerialName("name") val name: String,
    @SerialName("set_count") val setCount: Int,
)

@Serializable
public data class CatalogYearCount(
    @SerialName("year") val year: Int,
    @SerialName("n") val n: Int,
)

@Serializable
public data class CatalogYearDistributionResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("years") val years: List<YearCount>,
)

@Serializable
public data class YearCount(
    @SerialName("year") val year: Int?,
    @SerialName("n") val n: Int,
)
