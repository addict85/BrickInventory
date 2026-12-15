package ch.brickinventoryapp.share.ui.viewmodel

import ch.brickinventoryapp.dataapi.share.ShareResult

/** What a guest screen shows instead of data; each leads somewhere else. */
public sealed interface ShareProblem {
    /** Unreachable: „try again“. */
    public data object Offline : ShareProblem

    /** The server's certificate does not match the link (or no trusted CA): stop, never retry silently. */
    public data class Certificate(val pinned: Boolean) : ShareProblem

    /** Revoked or [expired]: offer to remove it. */
    public data class Ended(val expired: Boolean) : ShareProblem

    /** The guest session is gone: confirm again with the link. */
    public data object SessionInvalid : ShareProblem

    /** The link was only held in memory and the process has died since: open it again. */
    public data object LinkLost : ShareProblem

    public data object WrongCode : ShareProblem

    public data object TooMany : ShareProblem

    /** Any other answer, with the server's sentence if any. */
    public data class Other(val message: String) : ShareProblem
}

/** The problem of a failed call; null for an answer and for a view that is not shared (handled by hiding it). */
internal fun ShareResult<*>.problem(): ShareProblem? = when (this) {
    is ShareResult.Ok, ShareResult.ViewNotAllowed -> null
    is ShareResult.Ended -> ShareProblem.Ended(expired)
    ShareResult.SessionInvalid -> ShareProblem.SessionInvalid
    ShareResult.CodeInvalid -> ShareProblem.WrongCode
    ShareResult.TooMany -> ShareProblem.TooMany
    is ShareResult.CertificateRejected -> ShareProblem.Certificate(pinned)
    // The account's rule: what a retry may fix reads as offline, everything else names the server's sentence.
    is ShareResult.Failure -> if (cause.transient) ShareProblem.Offline else ShareProblem.Other(cause.message)
}
