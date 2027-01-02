package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.LogoutPath
import ch.brickinventoryapp.dataapi.session.UnsentEdits

/** Sign out, the way SessionService triggers it; this lets its test run without a context and image loader. */
public fun interface LogoutProcess {
    /** Reports whether the server revokes the token only later; null without a sign-in. */
    public suspend fun execute(guestShares: GuestShares, unsent: UnsentEdits): LogoutPath?

    /** At the start: what a sign-out cut off by the end of the process left on the device. */
    public suspend fun finishOpen(): Unit = Unit
}

/** The one step that SessionService knows from warming up. */
public fun interface WarmUp {
    public fun kick()
}

/**
 * What SessionService loads after a sign-in. The scope that holds these
 * lists lives one layer up, in the state (core-state); the session only knows these
 * four steps, otherwise it would depend on the scopes' filters.
 */
public interface FilterSource {
    public suspend fun loadFilter()
    public suspend fun loadMembers()
    public suspend fun fetchStorageLocations()
    public suspend fun loadOwnLocations()
}
