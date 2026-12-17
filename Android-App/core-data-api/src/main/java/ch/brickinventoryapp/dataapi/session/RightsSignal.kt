package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.StateFlow

/**
 * From the ServerGuard (403 `only_admins` on a token) to the SessionService, which follows up the admin
 * right. A state until acknowledgement: several 403s shortly in a row count once — a polling management page
 * should not trigger a series of /auth/me fetches —, and without a collector none gets lost.
 */
public interface RightsSignal {
    public val revoked: StateFlow<Boolean>
    public fun report()
    public fun acknowledge()
}
