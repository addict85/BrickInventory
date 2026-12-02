package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.BackgroundView
import ch.brickinventoryapp.model.domain.JobsView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The server's scheduled and background jobs (admins only): their schedule, the queue and
 * starting, cancelling or repeating one. The monitoring screen polls these on their own.
 */
public interface BackgroundJobsRepository {
    public suspend fun setJobSchedule(name: String, time: String? = null, minutes: Int? = null): Outcome<Unit>

    public suspend fun getJobs(): Outcome<JobsView>

    public suspend fun getBackgroundJobs(status: String? = null, kind: String? = null): Outcome<BackgroundView>

    public suspend fun requestJobCancel(id: String): Outcome<Unit>

    public suspend fun repeatJob(id: String): Outcome<Unit>

    /** true if a job was really created; false if one was already running. */
    public suspend fun startJobKind(kind: String): Outcome<Boolean>

    /** How many waiting jobs were removed. */
    public suspend fun emptyJobKind(kind: String): Outcome<Int>

    public suspend fun triggerCsvSync(): Outcome<Unit>

    /** How many sets were queued for re-reading. */
    public suspend fun reimportInstructions(): Outcome<Int>

    public suspend fun triggerPriceJob(): Outcome<Unit>
}
