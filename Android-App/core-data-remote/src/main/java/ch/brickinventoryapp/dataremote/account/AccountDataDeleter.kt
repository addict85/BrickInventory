package ch.brickinventoryapp.dataremote.account

import ch.brickinventoryapp.offline.OfflineStore
import javax.inject.Inject

/** What must disappear of the account's data at sign-out: local compartments and outbox. */
public fun interface AccountDataDeleter {
    public suspend fun deleteAccountData()
}

/**
 * Local compartments and outbox belong to the signed-in account. What is still waiting
 * in the outbox gets lost in the process — another account must not send it.
 */
public class AccountDataDeletion @Inject constructor(
    private val store: OfflineStore,
) : AccountDataDeleter {
    override suspend fun deleteAccountData() {
        store.empty()
    }
}
