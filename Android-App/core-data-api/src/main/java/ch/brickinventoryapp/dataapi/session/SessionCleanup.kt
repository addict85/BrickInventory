package ch.brickinventoryapp.dataapi.session

/** What stays on the device at sign-out: token, obligations, lists, files and image cache. */
public fun interface SessionCleanup {
    public suspend fun cleanUp(guestShares: GuestShares)
}

/**
 * Whether a sign-out also ends the shares received as a guest. They belong to no account and open without one, so
 * they stay unless the person asks (sign-out's choice) or the account goes for good (account deletion).
 */
public enum class GuestShares { KEEP, REMOVE }

/** Ends every received share at its server and forgets its credential; the share module implements it. */
public fun interface GuestShareCleanup {
    public suspend fun removeAll()
}
