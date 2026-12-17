package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.StateFlow

/**
 * The account still signs in with its start password: until it is replaced, the server rejects every fetch
 * with 403 `password_switch_needed`. The ServerGuard sets the state, the app then shows the form
 * „Startpasswort ersetzen“ instead of a chain of error messages.
 */
public interface PasswordRequired {
    public val needed: StateFlow<Boolean>
    public fun report()
    public fun done()
}
