package ch.brickinventoryapp.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.data.device.DevicesStore
import ch.brickinventoryapp.data.redemption.RedemptionPlanner
import ch.brickinventoryapp.data.token.TokenParts
import ch.brickinventoryapp.data.token.TokenStore
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CoroutineScope
import javax.inject.Provider

/**
 * Token parts for tests that do not look at the device lock: never locked, its own wipe.
 * A test of the lock passes its own [lockWipe] or [lock]; the app always gets Hilt's.
 */
internal fun testTokenParts(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    device: DevicesStore,
    scope: CoroutineScope,
    lockWipe: LockWipe = LockWipe(),
    lock: DeviceLock = DeviceLock { false },
): TokenParts = TokenParts(dataStore, vault, device, scope, lockWipe, lock)

/** The facade over [this] parts; without [redemption] a server switch schedules no job. */
internal fun TokenParts.store(redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} }): TokenStore =
    TokenStore(this, redemption)

/** A TokenStore over [testTokenParts]; a test of redemption passes its own [redemption]. */
internal fun testTokenStore(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    device: DevicesStore,
    scope: CoroutineScope,
    lockWipe: LockWipe = LockWipe(),
    lock: DeviceLock = DeviceLock { false },
    redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} },
): TokenStore = testTokenParts(dataStore, vault, device, scope, lockWipe, lock).store(redemption)
