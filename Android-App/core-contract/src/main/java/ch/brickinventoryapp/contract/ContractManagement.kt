// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")

package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.domain.RunStatus
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
public data class ApiLimits(
    @SerialName("rebrickable") val rebrickable: Int,
    @SerialName("bricklink") val bricklink: Int,
    @SerialName("brickset") val brickset: Int,
    @SerialName("brickowl") val brickowl: Int = 0,
)

@Serializable
public data class ApiLimitsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("limits") val limits: ApiLimits,
)

@Serializable
public data class BricksetQueueEntry(
    @SerialName("created_at") val createdAt: String?,
    @SerialName("set_number") val setNumber: String,
    @SerialName("name") val name: String?,
    @SerialName("attempts") val attempts: Int,
    @SerialName("retry_after") val retryAfter: String?,
    @SerialName("last_error") val lastError: String?,
)

@Serializable
public data class BricksetQueueResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("total") val total: Int,
    @SerialName("page") val page: Int,
    @SerialName("page_size") val pageSize: Int,
    @SerialName("count") val count: Int,
    @SerialName("entries") val entries: List<BricksetQueueEntry>,
)

@Serializable
public data class CacheStatsResponse(
    @SerialName("db_pool") val dbPool: DbPool,
    @SerialName("last_backup_at") val lastBackupAt: String?,
    @SerialName("success") val success: Boolean,
    @SerialName("prices") val prices: Int,
    @SerialName("subsets") val subsets: Int,
    @SerialName("catalog") val catalog: Int,
    @SerialName("price_stale") val priceStale: Int,
    @SerialName("rate_limits") val rateLimits: RateLimits?,
    @SerialName("degraded") val degraded: List<String> = emptyList(),
)

@Serializable
public data class CacheTtlResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("ttl") val ttl: String,
)

@Serializable
public data class CsvImportStatus(
    @SerialName("code") val code: String? = null,
    @SerialName("results") val results: List<CsvImportRow> = emptyList(),
    @SerialName("success") val success: Boolean,
    @SerialName("status") val status: RunStatus = RunStatus.UNKNOWN,
    @SerialName("total") val total: Int = 0,
    @SerialName("done") val done: Int = 0,
    @SerialName("current") val current: String? = null,
    @SerialName("ok") val ok: Int = 0,
    @SerialName("warn") val warn: Int = 0,
    @SerialName("err") val err: Int = 0,
    @SerialName("error") val error: String?,
    @SerialName("finished_at") val finishedAt: String = "",
)

@Serializable
public class Diagnosis

@Serializable
public data class ImageDiagnosis(
    @SerialName("success") val success: Boolean,
    @SerialName("set_number") val setNumber: String,
    @SerialName("findings") val findings: List<TextPart>,
    @SerialName("database") val database: ImageDiagnosisDatabase,
    @SerialName("local") val local: ImageDiagnosisLocal,
    @SerialName("proxy") val proxy: ImageDiagnosisProxy,
    @SerialName("marker") val marker: ImageDiagnosisMarker?,
)

@Serializable
public data class ImageDiagnosisDatabase(
    @SerialName("account_count") val accountCount: Int,
    @SerialName("image_local") val imageLocal: String?,
    @SerialName("image_url") val imageUrl: String?,
    @SerialName("catalog_image") val catalogImage: String?,
)

@Serializable
public data class ImageDiagnosisLocal(
    @SerialName("original") val original: ImageDiagnosisLocalOriginal,
    @SerialName("preview") val preview: ImageDiagnosisLocalPreview,
)

@Serializable
public data class ImageDiagnosisLocalOriginal(
    @SerialName("existing") val existing: Boolean,
    @SerialName("bytes") val bytes: Int,
    @SerialName("changed") val changed: String? = null,
)

@Serializable
public data class ImageDiagnosisLocalPreview(
    @SerialName("existing") val existing: Boolean,
    @SerialName("bytes") val bytes: Int,
    @SerialName("changed") val changed: String? = null,
)

@Serializable
public data class ImageDiagnosisMarker(
    @SerialName("since") val since: String?,
    @SerialName("reason") val reason: String?,
)

@Serializable
public data class ImageDiagnosisProxy(
    @SerialName("cached") val cached: Boolean,
    @SerialName("address") val address: String? = null,
)

@Serializable
public data class ImageMarkerForgotten(
    @SerialName("success") val success: Boolean,
    @SerialName("removed") val removed: Int,
    @SerialName("hint") val hint: String,
)

@Serializable
public data class Job(
    @SerialName("id") val id: String,
    @SerialName("type") val type: String,
    @SerialName("status") val status: String,
    @SerialName("attempts") val attempts: Int,
    @SerialName("max_attempts") val maxAttempts: Int,
    @SerialName("due_at") val dueAt: String?,
    @SerialName("deadline_at") val deadlineAt: String?,
    @SerialName("started_at") val startedAt: String?,
    @SerialName("created_at") val createdAt: String?,
    @SerialName("updated_at") val updatedAt: String?,
    @SerialName("progress") val progress: JobProgress?,
    @SerialName("error_message") val errorMessage: String?,
    @SerialName("scheduled") val scheduled: Boolean,
    @SerialName("waiting") val waiting: Boolean,
    @SerialName("set_number") val setNumber: String?,
)

@Serializable
public data class JobChange(
    @SerialName("success") val success: Boolean,
    @SerialName("id") val id: String,
    @SerialName("status") val status: String,
)

@Serializable
public data class JobCounter(
    @SerialName("type") val type: String,
    @SerialName("status") val status: String,
    @SerialName("count") val count: Int,
)

@Serializable
public data class JobKindDrain(
    @SerialName("success") val success: Boolean,
    @SerialName("kind") val kind: String,
    @SerialName("removed") val removed: Int,
)

@Serializable
public data class JobKindStart(
    @SerialName("success") val success: Boolean,
    @SerialName("kind") val kind: String,
    @SerialName("started") val started: Boolean,
)

@Serializable
public data class JobPause(
    @SerialName("type") val type: String,
    @SerialName("until_at") val untilAt: String?,
    @SerialName("reason") val reason: String?,
)

@Serializable
public data class JobProcess(
    @SerialName("heartbeat") val heartbeat: String?,
    @SerialName("age_seconds") val ageSeconds: Int?,
    @SerialName("running") val running: Boolean,
)

@Serializable
public data class JobProgress(
    @SerialName("done") val done: Int? = null,
    @SerialName("total") val total: Int? = null,
    @Deprecated("deprecated, dropped with API version 3; use parts instead", level = DeprecationLevel.ERROR)
    @SerialName("text") val text: String? = null,
    @SerialName("parts") val parts: List<TextPart> = emptyList(),
)

@Serializable
public data class JobQueueResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("jobs") val jobs: List<Job>,
    @SerialName("summary") val summary: List<JobCounter>,
    @SerialName("pauses") val pauses: List<JobPause>,
    @SerialName("image_demand") val imageDemand: Int,
    @SerialName("job_process") val jobProcess: JobProcess,
)

@Serializable
public data class JobSchedule(
    @SerialName("type") val type: String,
    @SerialName("time") val time: String? = null,
    @SerialName("minutes") val minutes: Int? = null,
)

@Serializable
public data class JobStatus(
    @SerialName("last_run") val lastRun: JsonElement? = null,
    @SerialName("can_redownload") val canRedownload: Boolean = false,
    @SerialName("queue") val queue: Int? = null,
    @SerialName("queue_last_run") val queueLastRun: JsonElement? = null,
    @Deprecated("deprecated, dropped with API version 3; use the key in jobs instead", level = DeprecationLevel.ERROR)
    @SerialName("label") val label: String? = null,
    @SerialName("status") val status: RunStatus,
    @SerialName("progress") val progress: Int,
    @SerialName("total") val total: Int,
    @Deprecated("deprecated, dropped with API version 3; use sub_parts instead", level = DeprecationLevel.ERROR)
    @SerialName("sub") val sub: String? = null,
    @SerialName("sub_parts") val subParts: List<TextPart>,
)

@Serializable
public data class JobsDatabase(
    @SerialName("instr_queue") val instrQueue: JobsDatabaseInstrQueue,
    @SerialName("bl_mapping") val blMapping: JobsDatabaseBlMapping,
    @SerialName("csv_cache") val csvCache: JobsDatabaseCsvCache,
)

@Serializable
public data class JobsDatabaseBlMapping(
    @SerialName("mapped") val mapped: Int,
    @SerialName("total") val total: Int,
)

@Serializable
public data class JobsDatabaseCsvCache(
    @SerialName("parts") val parts: Int,
    @SerialName("inventory_parts") val inventoryParts: Int,
    @SerialName("last_sync") val lastSync: String?,
)

@Serializable
public data class JobsDatabaseInstrQueue(
    @SerialName("pending") val pending: Int,
    @SerialName("done") val done: Int,
    @SerialName("failed") val failed: Int,
)

@Serializable
public data class JobsResponse(
    @SerialName("db") val db: JobsDatabase,
    @SerialName("success") val success: Boolean,
    @SerialName("jobs") val jobs: Map<String, JobStatus>,
    @SerialName("schedules") val schedules: Map<String, JobSchedule>,
    @SerialName("degraded") val degraded: List<String> = emptyList(),
    @SerialName("proxy_hint") val proxyHint: JobsResponseProxyHint? = null,
)

@Serializable
public data class JobsResponseProxyHint(
    @SerialName("kind") val kind: String,
    @SerialName("vars") val vars: JobsResponseProxyHintVars,
)

@Serializable
public data class JobsResponseProxyHintVars(
    @SerialName("ip") val ip: String,
    @SerialName("minutes") val minutes: Int = 0,
    @SerialName("count") val count: Int = 0,
)

@Serializable
public data class LogEntries(
    @SerialName("success") val success: Boolean,
    @SerialName("entries") val entries: List<LogEntriesEntriesEntry>,
)

@Serializable
public data class LogEntriesEntriesEntry(
    @SerialName("id") val id: Int,
    @SerialName("occurred_at") val occurredAt: String,
    @SerialName("action") val action: String,
    @SerialName("details") val details: String?,
    @SerialName("target_id") val targetId: Int?,
    @SerialName("target_name") val targetName: String?,
    @SerialName("admin_id") val adminId: Int?,
    @SerialName("admin_name") val adminName: String?,
)

@Serializable
public data class LogResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("minutes") val minutes: Int,
    @SerialName("count") val count: Int,
    @SerialName("logs") val logs: List<LogRow>,
)

@Serializable
public data class LogRow(
    @SerialName("id") val id: Int? = null,
    @SerialName("level") val level: String? = null,
    @SerialName("message") val message: String? = null,
    @SerialName("logged_at") val loggedAt: String? = null,
)

@Serializable
public data class PriceJobState(
    @SerialName("success") val success: Boolean,
    @SerialName("job") val job: PriceJobStateJob,
    @SerialName("rate_limit") val rateLimit: PriceJobStateRateLimit,
)

@Serializable
public data class PriceJobStateJob(
    @SerialName("running") val running: Boolean,
    @SerialName("last_run") val lastRun: String?,
    @SerialName("next_run") val nextRun: String?,
    @SerialName("last_errors") val lastErrors: Int,
    @SerialName("log") val log: List<String>,
    @SerialName("last_duration") val lastDuration: Double? = null,
    @SerialName("last_updated") val lastUpdated: Double? = null,
    @SerialName("progress") val progress: PriceJobStateJobProgress? = null,
)

@Serializable
public data class PriceJobStateJobProgress(
    @SerialName("current") val current: Int,
    @SerialName("total") val total: Int,
    @SerialName("set") val set: String?,
)

@Serializable
public data class PriceJobStateRateLimit(
    @SerialName("count") val count: Int,
    @SerialName("limit") val limit: Int,
    @SerialName("remaining") val remaining: Int,
    @SerialName("date") val date: String? = null,
)

@Serializable
public data class RateLimit(
    @SerialName("date") val date: String? = null,
    @SerialName("count") val count: Int,
    @SerialName("limit") val limit: Int,
    @SerialName("remaining") val remaining: Int,
)

@Serializable
public data class RateLimits(
    @SerialName("bricklink") val bricklink: RateLimit,
    @SerialName("rebrickable") val rebrickable: RateLimit,
    @SerialName("brickset") val brickset: RateLimit,
    @SerialName("brickowl") val brickowl: RateLimit? = null,
)

@Serializable
public data class RequestBindingResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("unbound_families") val unboundFamilies: Int,
    @SerialName("unattested_families") val unattestedFamilies: Int = 0,
    @SerialName("required_from") val requiredFrom: String?,
)
