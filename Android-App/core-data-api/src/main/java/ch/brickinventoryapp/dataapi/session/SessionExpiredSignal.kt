package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Connects the interceptor (sees the 401 first) with the SessionService (the only one to sign out). A state until
 * acknowledged, not an event: a 401 before the first collector (cold start, worker) would be lost.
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
