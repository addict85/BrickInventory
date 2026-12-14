package ch.brickinventoryapp.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.data.device.DevicesStore
import ch.brickinventoryapp.data.redemption.RedemptionPlanner
import ch.brickinventoryapp.data.token.TokenStore
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CoroutineScope
import javax.inject.Provider

/**
 * A TokenStore for tests that do not look at the device lock: never locked, its own wipe, no redemption job.
 * A test of lock or redemption passes its own [lockWipe], [lock] or [redemption]; the app always gets Hilt's.
 */
internal fun testTokenStore(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    device: DevicesStore,
    scope: CoroutineScope,
    lockWipe: LockWipe = LockWipe(),
    lock: DeviceLock = DeviceLock { false },
    redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} },
): TokenStore = TokenStore(dataStore, vault, device, scope, lockWipe, lock, redemption)
