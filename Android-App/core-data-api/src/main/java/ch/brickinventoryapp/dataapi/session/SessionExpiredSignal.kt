package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.StateFlow

/**
 * Connects the interceptor (sees the 401 first) with the SessionService (the only one to sign out). A state until
 * acknowledged, not an event: a 401 before the first collector (cold start, worker) would be lost.
 */
public interface SessionExpiredSignal {
    public val expired: StateFlow<Boolean>

    /** Why the last 401 signed out; read together with [expired]. */
    public val reason: ExpiryReason

    public fun notifyExpired(reason: ExpiryReason = ExpiryReason.TOKEN)

    /** The consumer has reacted; a further 401 reports again. */
    public fun acknowledge()
}

/** The person needs to know whether signing in again is all, or whether the server wants this device bound. */
public enum class ExpiryReason {
    TOKEN,

    /** The server wants a request proof this device cannot give (`request_proof_required` / `_invalid`). */
    DEVICE_UNBOUND,
}
