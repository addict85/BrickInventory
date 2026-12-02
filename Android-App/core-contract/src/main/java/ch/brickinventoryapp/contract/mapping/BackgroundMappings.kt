package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.Job
import ch.brickinventoryapp.contract.JobQueueResponse
import ch.brickinventoryapp.model.domain.BackgroundView
import ch.brickinventoryapp.model.domain.JobPauseView
import ch.brickinventoryapp.model.domain.JobStatus
import ch.brickinventoryapp.model.domain.JobView

public fun Job.asView(): JobView = JobView(
    id = id, kind = type, status = JobStatus.from(status),
    attempt = attempts, maxAttempts = maxAttempts, scheduled = scheduled, dueFrom = dueAt,
    progressCount = progress?.let { f -> if (f.done != null && f.total != null) "${f.done}/${f.total}" else null },
    progressParts = progress?.parts.orEmpty().map { it.asView() },
    error = errorMessage?.takeIf { it.isNotBlank() }, setNumber = setNumber,
)

public fun JobQueueResponse.asView(): BackgroundView = BackgroundView(
    jobs = jobs.map { it.asView() },
    pauses = pauses.map { JobPauseView(it.type, it.untilAt, it.reason.orEmpty()) },
    imageDemand = imageDemand,
    jobProcessRunning = jobProcess.running,
)
