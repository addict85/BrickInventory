package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * From the ServerGuard (403 `only_admins` on a token) to the SessionService, which follows up the admin
 * right. A state until acknowledgement: several 403s shortly in a row count once — a polling management page
 * should not trigger a series of /auth/me fetches —, and without a collector none gets lost.
 */
public interface RightsSignal {
    public val revoked: StateFlow<Boolean>
    public fun report()
    public fun acknowledge()

    /** The one way to build it, for Hilt and tests alike; the implementation stays internal. */
    public companion object {
        public operator fun invoke(): RightsSignal = RightsState()
    }
}

internal class RightsState : RightsSignal {
    private val _revoked = MutableStateFlow(false)
    override val revoked: StateFlow<Boolean> = _revoked.asStateFlow()

    override fun report() { _revoked.value = true }
    override fun acknowledge() { _revoked.value = false }
}
