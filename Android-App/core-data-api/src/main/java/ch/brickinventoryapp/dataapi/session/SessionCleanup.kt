package ch.brickinventoryapp.dataapi.session

/** What stays on the device at sign-out: token, obligations, lists, files and image cache. */
public fun interface SessionCleanup {
    public suspend fun cleanUp(guestShares: GuestShares)

    /** Takes up a cleanup the process did not live to finish; does nothing if none is open. */
    public suspend fun finishOpen(): Unit = Unit
}

/**
 * Whether a sign-out also ends the shares received as a guest. They belong to no account and open without one, so
 * they stay unless the person asks (sign-out's choice) or the account goes for good (account deletion).
 */
public enum class GuestShares { KEEP, REMOVE }

/**
 * What happens at sign-out to edits the server has not got yet. They exist only on this device, so they stay for the
 * account's next sign-in unless the person gives them up knowingly (sign-out's question) or the account goes for good.
 */
public enum class UnsentEdits { KEEP, DROP }

/** Ends every received share at its server and forgets its credential; the share module implements it. */
public fun interface GuestShareCleanup {
    public suspend fun removeAll()
}
