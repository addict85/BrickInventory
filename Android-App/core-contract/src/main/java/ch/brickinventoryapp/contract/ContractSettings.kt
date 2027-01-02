// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")

package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.appearance.DesignOrNothing
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class AppThemeResponse(
    @SerialName("success") val success: Boolean,
    @Serializable(with = DesignOrNothing::class) @SerialName("theme") val theme: Design?,
    @Serializable(with = DesignOrNothing::class) @SerialName("preset") val preset: Design?,
    @Serializable(with = DesignOrNothing::class) @SerialName("own") val own: Design?,
)

@Serializable
public data class Backup(
    @SerialName("version") val version: String,
    @SerialName("exported_at") val exportedAt: String,
    @SerialName("exported_by") val exportedBy: String?,
    @SerialName("global") val global: Map<String, String>,
    @SerialName("user_settings") val userSettings: Map<String, String>,
)

@Serializable
public data class BackupRestored(
    @SerialName("success") val success: Boolean,
    @SerialName("imported") val imported: Int,
    @SerialName("scope") val scope: String,
    @SerialName("smtp_skipped") val smtpSkipped: List<String>,
)

@Serializable
public data class DefaultConditionResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("condition") val condition: Condition,
)

@Serializable
public data class Health(
    @SerialName("status") val status: String,
    @SerialName("startup") val startup: StartupStatus? = null,
    @SerialName("db_pool") val dbPool: DbPool? = null,
    @SerialName("uptime_seconds") val uptimeSeconds: Int = 0,
    @SerialName("release") val release: String = "",
)

@Serializable
public data class Heartbeat(
    @SerialName("status") val status: String,
)

@Serializable
public data class RawSettings(
    @SerialName("success") val success: Boolean,
    @SerialName("settings") val settings: Map<String, String>,
    @SerialName("effective_condition") val effectiveCondition: String,
)

@Serializable
public data class SettingsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("settings") val settings: UserSettings,
)

@Serializable
public data class Setup(
    @SerialName("success") val success: Boolean,
    @SerialName("open") val open: Boolean,
    @SerialName("change_password") val changePassword: Boolean,
    @SerialName("sources") val sources: SetupSources,
)

@Serializable
public data class SetupSources(
    @SerialName("rebrickable") val rebrickable: Boolean,
    @SerialName("bricklink") val bricklink: Boolean,
    @SerialName("brickset") val brickset: Boolean,
)

@Serializable
public data class SetupState(
    @SerialName("success") val success: Boolean,
    @SerialName("done") val done: Boolean,
    @SerialName("configured") val configured: Boolean,
    @SerialName("steps") val steps: List<SetupStateStepsEntry>,
    @SerialName("ca") val ca: SetupStateCa,
    @SerialName("base_url") val baseUrl: String?,
    @SerialName("https") val https: Boolean,
    @SerialName("degraded") val degraded: List<String> = emptyList(),
)

@Serializable
public data class SetupStateCa(
    @SerialName("existing") val existing: Boolean,
    @SerialName("fp_hex") val fpHex: String = "",
    @SerialName("cert_sha256") val certSha256: String = "",
    @SerialName("valid_until") val validUntil: String = "",
    @SerialName("download") val download: String,
)

@Serializable
public data class SetupStateStepsEntry(
    @SerialName("id") val id: String,
    @SerialName("ok") val ok: Boolean,
    @SerialName("required") val required: Boolean,
)

@Serializable
public data class SmtpProbe(
    @SerialName("mode") val mode: String?,
    @SerialName("success") val success: Boolean,
)

@Serializable
public data class StartupStatus(
    @SerialName("error") val error: String? = null,
    @SerialName("path") val path: String? = null,
    @SerialName("ready") val ready: Boolean,
    @SerialName("step_parts") val stepParts: List<TextPart>,
    @SerialName("progress") val progress: Double,
    @SerialName("total") val total: Int,
    @SerialName("sub") val sub: String?,
)

@Serializable
public data class TlsState(
    @SerialName("success") val success: Boolean,
    @SerialName("https") val https: Boolean,
    @SerialName("pairing_available") val pairingAvailable: Boolean,
    @SerialName("fp") val fp: String?,
    @SerialName("fp_hex") val fpHex: String = "",
    @SerialName("leaf_hex") val leafHex: String = "",
    @SerialName("cert_sha256") val certSha256: String = "",
    @SerialName("subject") val subject: String = "",
    @SerialName("valid_until") val validUntil: String = "",
    @SerialName("download") val download: String = "",
)

@Serializable
public data class UserSettings(
    @SerialName("currency") val currency: CurrencyCode,
    @SerialName("price_condition") val priceCondition: Condition,
    @Deprecated("deprecated, dropped with API version 3; use GET /api/v2/admin/cache-ttl instead", level = DeprecationLevel.ERROR)
    @SerialName("price_cache_ttl") val priceCacheTtl: String? = null,
    @SerialName("default_price_condition") val defaultPriceCondition: Condition,
    @SerialName("user_default_condition") val userDefaultCondition: Condition?,
    @SerialName("effective_condition") val effectiveCondition: Condition,
    @Serializable(with = DesignOrNothing::class) @SerialName("app_theme") val appTheme: Design?,
    @SerialName("remove_empty_vouchers") val removeEmptyVouchers: Boolean,
)
