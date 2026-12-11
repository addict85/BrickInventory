package ch.brickinventoryapp.model.domain

/** State of a job; whatever the server newly introduces lands at UNKNOWN instead of breaking. */

public enum class JobStatus {
    OPEN, RUNNING, ERROR, CANCELLED, DONE, UNKNOWN;

    public companion object {
        public fun from(s: String): JobStatus = when (s) {
            "pending" -> OPEN
            "running" -> RUNNING
            "error" -> ERROR
            "cancelled" -> CANCELLED
            "done" -> DONE
            else -> UNKNOWN
        }
    }
}

/**
 * A job as the list shows it: what one may do with it is already
 * decided — the same rule as the server (cancel only open/running,
 * retry only error/cancelled), so that no button surely leads into a 409.
 */
public data class JobView(
    val id: String,
    val kind: String,
    val status: JobStatus,
    val attempt: Int,
    val maxAttempts: Int,
    val scheduled: Boolean,
    val dueFrom: String?,
    /** "done/total" while the job counts. */
    val progressCount: String?,
    val progressParts: List<TextPartView> = emptyList(),
    val error: String?,
    val setNumber: String?,
) {
    public val cancellable: Boolean get() = status == JobStatus.OPEN || status == JobStatus.RUNNING
    public val retryable: Boolean get() = status == JobStatus.ERROR || status == JobStatus.CANCELLED
}

public data class JobPauseView(val kind: String, val until: String?, val reason: String)

public data class BackgroundView(
    val jobs: List<JobView>,
    val pauses: List<JobPauseView>,
    val imageDemand: Int,
    /** False: no job process reports — then none of the jobs moves. */
    val jobProcessRunning: Boolean,
)
