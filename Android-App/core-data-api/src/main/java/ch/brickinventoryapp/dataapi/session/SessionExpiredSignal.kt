package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Connects the OkHttp interceptor (sees first that the server returns a
 * 401) with the SessionService (the only one allowed to sign out).
 * A state until acknowledgement instead of an event: a 401 before the first
 * collector (cold start, worker) would otherwise get lost.
 */
public interface SessionExpiredSignal {
    public val expired: StateFlow<Boolean>
    public fun notifyExpired()

    /** The consumer has reacted; a further 401 reports again. */
    public fun acknowledge()

    /** The one way to build it, for Hilt and tests alike; the implementation stays internal. */
    public companion object {
        public operator fun invoke(): SessionExpiredSignal = ExpiredState()
    }
}

internal class ExpiredState : SessionExpiredSignal {
    private val _expired = MutableStateFlow(false)
    override val expired: StateFlow<Boolean> = _expired.asStateFlow()

    override fun notifyExpired() { _expired.value = true }
    override fun acknowledge() { _expired.value = false }
}
