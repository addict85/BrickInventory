// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")
@file:OptIn(ExperimentalSerializationApi::class)

package ch.brickinventoryapp.contract

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class ProbeResponse(
    @SerialName("id") val id: Int,
    @SerialName("name") val name: String,
    @SerialName("price") val price: Double? = null,
    @SerialName("tags") val tags: List<String>,
    @SerialName("status") val status: ProbeStatus? = null,
    @Deprecated("deprecated, dropped with API version 3; use price instead", level = DeprecationLevel.ERROR)
    @SerialName("old_total") val oldTotal: String? = null,
)

@Serializable(with = ProbeStatusSerializer::class)
public enum class ProbeStatus {
    ACTIVE,
    ARCHIVED,

    /** A value only a newer server knows. */
    UNKNOWN,
}

internal object ProbeStatusSerializer : OpenEnumSerializer<ProbeStatus>(
    "ProbeStatus", ProbeStatus.UNKNOWN,
    "active" to ProbeStatus.ACTIVE,
    "archived" to ProbeStatus.ARCHIVED,
)

@Serializable
public data class ProbeUpdate(
    @SerialName("name") val name: String,
    @SerialName("note") @EncodeDefault(EncodeDefault.Mode.NEVER) val note: String? = null,
)
