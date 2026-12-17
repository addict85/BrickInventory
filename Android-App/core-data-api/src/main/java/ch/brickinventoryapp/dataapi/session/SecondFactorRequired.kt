package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.StateFlow

/**
 * Admin rights without a set-up second factor: until it is confirmed, the server
 * rejects almost every fetch with 403 `second_factor_required`. Set by the
 * ServerGuard and from /auth/me; the app then shows only the setup form.
 */
public interface SecondFactorRequired {
    public val needed: StateFlow<Boolean>
    public fun report()
    public fun done()
}
