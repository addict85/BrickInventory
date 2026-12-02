package ch.brickinventoryapp.model.domain

// Jobs, Brickset queue, caches and quotas in the monitoring.

/** A server sentence as code and values: the display holds the words, in the reader's language. */
data class TextPartView(val code: String, val values: Map<String, String> = emptyMap(), val holding: Boolean = false)

/** A tile; its name comes from its key in [JobsView.jobs]. */
data class JobStateView(
    val status: RunStatus = RunStatus.IDLE,
    val progress: Int = 0,
    val total: Int = 0,
    val parts: List<TextPartView> = emptyList(),
)

/** The server's jobs and their schedule, from one response. */
data class JobsView(
    val jobs: Map<String, JobStateView> = emptyMap(),
    val schedules: Map<String, ScheduleView> = emptyMap(),
)

data class ScheduleView(
    val type: String = "daily",
    val time: String? = null,
    val minutes: Int? = null,
)

data class BricksetEntryView(
    val setNumber: String,
    val name: String? = null,
    val attempts: Int = 0,
    val retryAfter: String? = null,
    val lastError: String? = null,
)

data class CacheMetricsView(
    val prices: Int = 0,
    val subsets: Int = 0,
    val catalog: Int = 0,
    val priceStale: Int = 0,
    val rateLimits: QuotasView? = null,
)

data class QuotasView(
    val bricklink: QuotaView = QuotaView(),
    val rebrickable: QuotaView = QuotaView(),
    val brickset: QuotaView = QuotaView(),
)

data class QuotaView(
    val count: Int = 0,
    val limit: Int = 0,
    val remaining: Int = 0,
)

data class ApiLimitsView(
    val rebrickable: Int = 0,
    val bricklink: Int = 0,
    val brickset: Int = 0,
)
