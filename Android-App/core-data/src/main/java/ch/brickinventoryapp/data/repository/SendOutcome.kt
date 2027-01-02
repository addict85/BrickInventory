package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing

/** What the server said about an edit. */
public sealed class SendOutcome {
    /** Arrived; [version] is the entry's version afterwards, [createdSet] the set number the server created. */
    public data class Accepted(public val version: String? = null, public val createdSet: String? = null) : SendOutcome()

    /**
     * The server refuses (4xx): retrying changes nothing, the edit is discarded. [alreadySent]: it had taken the edit
     * before and only cannot repeat its answer, so the edit must not go out again under a new key.
     */
    public data class Rejected(
        public val message: String,
        public val httpCode: Int?,
        public val alreadySent: Boolean = false,
    ) : SendOutcome()

    /** Unreachable, timeout, 5xx, session expired: once more later. */
    public data object Later : SendOutcome()

    /** 409 edit_conflict: the entry changed elsewhere since [Editing.base]; [server] its state now. */
    public data class Conflict(public val server: EntryValues?) : SendOutcome()
}

/**
 * Classifies a response. 401, 408, 426 and 429 are 4xx but no verdict on the edit: after signing in again, an
 * update of the app or some waiting it succeeds. Nor is a 409 that the same key's first request still runs; held
 * instead, „Erneut versuchen“ would send the edit a second time under a new key. A 2xx without a body has arrived.
 */
public fun classify(r: Outcome<*>): SendOutcome = when (r) {
    is Outcome.Success -> SendOutcome.Accepted()
    is Outcome.Failure -> classifyError(r)
}

/** When deleting, „does not exist (any more)“ is the goal: a 404 has arrived, not been refused. */
public fun classifyDeletion(r: Outcome<*>): SendOutcome =
    if (r is Outcome.Failure.Server && r.status == 404) SendOutcome.Accepted() else classify(r)

// Without an HTTP status the server has not judged (network, break, exception): once more later.
private fun classifyError(r: Outcome.Failure): SendOutcome = when (r) {
    is Outcome.Failure.EmptyResponse -> SendOutcome.Accepted()
    is Outcome.Failure.Server ->
        if (r.status in 400..499 && r.status !in NO_VERDICT && r.code != ErrorCode.IDEMPOTENCY_RUNNING) {
            SendOutcome.Rejected(r.message, r.status, alreadySent = r.code == ErrorCode.IDEMPOTENCY_NOT_REPEATABLE)
        } else {
            SendOutcome.Later
        }
    is Outcome.Failure.Refusal -> SendOutcome.Rejected(r.message, null)
    is Outcome.Failure.Rejected, is Outcome.Failure.Network, Outcome.Failure.Timeout,
    Outcome.Failure.Cancelled, Outcome.Failure.Plaintext, is Outcome.Failure.Unknown -> SendOutcome.Later
}

private val NO_VERDICT = setOf(401, 408, 426, 429)
