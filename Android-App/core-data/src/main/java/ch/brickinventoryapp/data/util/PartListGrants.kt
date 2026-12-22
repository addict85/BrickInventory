package ch.brickinventoryapp.data.util

/**
 * Ends every read grant on the exported parts list. The ContentProvider that hands it out is an Android component
 * in core-data-sync, above the data layer; sign-out reaches it through this interface, which core-data-sync binds.
 */
public fun interface PartListGrants {
    public fun revoke()
}
