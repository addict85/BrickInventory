package ch.brickinventoryapp.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.data.device.AlarmPrefs
import ch.brickinventoryapp.data.device.AppearancePrefs
import ch.brickinventoryapp.data.device.DetailVault
import ch.brickinventoryapp.data.device.DeviceMirror
import ch.brickinventoryapp.data.device.DeviceTrust
import ch.brickinventoryapp.data.device.FailedRedemptionLog
import ch.brickinventoryapp.data.device.LanguagePrefs
import ch.brickinventoryapp.data.device.PrewarmPrefs
import ch.brickinventoryapp.data.device.WidgetPrefs
import ch.brickinventoryapp.data.redemption.RedemptionPlanner
import ch.brickinventoryapp.data.token.TokenParts
import ch.brickinventoryapp.data.token.TokenStore
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.TrustCipher
import kotlinx.coroutines.CoroutineScope
import javax.inject.Provider

/** The device stores over one DataStore and the shared mirror, wired as Hilt does. */
internal class TestDevice(ctx: Context, dataStore: DataStore<Preferences>, cipher: TrustCipher) {
    val mirror = DeviceMirror(ctx)
    val vault = DetailVault(cipher)
    val trust = DeviceTrust(mirror, cipher)
    val widget = WidgetPrefs(mirror, vault)
    val language = LanguagePrefs(dataStore, mirror)
    val appearance = AppearancePrefs(dataStore, mirror, language, widget)
    val alarm = AlarmPrefs(dataStore)
    val prewarm = PrewarmPrefs(dataStore, alarm)
    val failures = FailedRedemptionLog(mirror, vault)
}

/**
 * Token parts for tests that do not look at the device lock: never locked, its own wipe.
 * A test of the lock passes its own [lockWipe] or [lock]; the app always gets Hilt's.
 */
internal fun testTokenParts(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    device: TestDevice,
    scope: CoroutineScope,
    lockWipe: LockWipe = LockWipe(),
    lock: DeviceLock = DeviceLock { false },
): TokenParts = TokenParts(dataStore, vault, device.vault, device.trust, scope, lockWipe, lock)

/** The facade over [this] parts; without [redemption] a server switch schedules no job. */
internal fun TokenParts.store(redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} }): TokenStore =
    TokenStore(this, redemption)

/** A TokenStore over [testTokenParts]; a test of redemption passes its own [redemption]. */
internal fun testTokenStore(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    device: TestDevice,
    scope: CoroutineScope,
    lockWipe: LockWipe = LockWipe(),
    lock: DeviceLock = DeviceLock { false },
    redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} },
): TokenStore = testTokenParts(dataStore, vault, device, scope, lockWipe, lock).store(redemption)
