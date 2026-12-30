package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.ApiLimits
import ch.brickinventoryapp.contract.BricksetQueueEntry
import ch.brickinventoryapp.contract.CacheStatsResponse
import ch.brickinventoryapp.contract.JobSchedule
import ch.brickinventoryapp.contract.JobStatus
import ch.brickinventoryapp.contract.RateLimit
import ch.brickinventoryapp.contract.RateLimits
import ch.brickinventoryapp.contract.TextPart
import ch.brickinventoryapp.model.domain.ApiLimitsView
import ch.brickinventoryapp.model.domain.BricksetEntryView
import ch.brickinventoryapp.model.domain.CacheMetricsView
import ch.brickinventoryapp.model.domain.JobStateView
import ch.brickinventoryapp.model.domain.QuotaView
import ch.brickinventoryapp.model.domain.QuotasView
import ch.brickinventoryapp.model.domain.ScheduleView
import ch.brickinventoryapp.model.domain.TextPartView
import kotlinx.serialization.json.JsonPrimitive

public fun JobStatus.asView(): JobStateView = JobStateView(
    status = status,
    progress = progress,
    total = total,
    parts = subParts.map { it.asView() },
)

public fun TextPart.asView(): TextPartView = TextPartView(
    code = code,
    values = values.mapValues { (_, v) -> (v as? JsonPrimitive)?.content.orEmpty() },
    holding = ago == "holding",
)

public fun JobSchedule.asView(): ScheduleView = ScheduleView(
    type = type,
    time = time,
    minutes = minutes,
)

public fun BricksetQueueEntry.asView(): BricksetEntryView = BricksetEntryView(
    setNumber = setNumber,
    name = name,
    attempts = attempts,
    retryAfter = retryAfter,
    lastError = lastError,
)

public fun CacheStatsResponse.asView(): CacheMetricsView = CacheMetricsView(
    prices = prices,
    subsets = subsets,
    catalog = catalog,
    priceStale = priceStale,
    rateLimits = rateLimits?.asView(),
)

public fun RateLimits.asView(): QuotasView = QuotasView(
    bricklink = bricklink.asView(),
    rebrickable = rebrickable.asView(),
    brickset = brickset.asView(),
    brickowl = brickowl?.asView(),
)

public fun RateLimit.asView(): QuotaView = QuotaView(
    count = count,
    limit = limit,
    remaining = remaining,
)

public fun ApiLimits.asView(): ApiLimitsView = ApiLimitsView(
    rebrickable = rebrickable,
    bricklink = bricklink,
    brickset = brickset,
    // An older server leaves the field out, which arrives as 0; a real limit starts at 1.
    brickowl = brickowl.takeIf { it > 0 },
)
