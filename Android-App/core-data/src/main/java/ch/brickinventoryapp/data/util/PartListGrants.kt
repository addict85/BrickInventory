package ch.brickinventoryapp.data.util

/**
 * Ends every read grant on the exported parts list. The ContentProvider that hands it out is an Android component
 * in core-services, above the data layer; sign-out reaches it through this interface, which core-services binds.
 */
public fun interface PartListGrants {
    public fun revoke()
}
