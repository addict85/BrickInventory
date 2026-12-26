package ch.brickinventoryapp.dataremote.account

import ch.brickinventoryapp.offline.OfflineStore
import javax.inject.Inject

/** What must disappear of the account's data at sign-out: the local copies of its lists. */
public fun interface AccountDataDeleter {
    public suspend fun deleteAccountData()
}

/**
 * The local lists belong to the signed-in account and come back from the server. Its unsent edits do not: they stay
 * under its area, which no other account reads or sends, unless Logout gave them up before.
 */
public class AccountDataDeletion @Inject constructor(
    private val store: OfflineStore,
) : AccountDataDeleter {
    override suspend fun deleteAccountData() {
        store.empty()
    }
}
