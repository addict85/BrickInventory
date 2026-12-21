package ch.brickinventoryapp.dataremote.testing

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.dataremote.device.AlarmPrefs
import ch.brickinventoryapp.dataremote.device.AppearancePrefs
import ch.brickinventoryapp.dataremote.device.DetailVault
import ch.brickinventoryapp.dataremote.device.DeviceMirror
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.device.FailedRedemptionLog
import ch.brickinventoryapp.dataremote.device.LanguagePrefs
import ch.brickinventoryapp.dataremote.device.PrewarmPrefs
import ch.brickinventoryapp.dataremote.device.SessionEnd
import ch.brickinventoryapp.dataremote.device.WidgetPrefs
import ch.brickinventoryapp.dataremote.redemption.RedemptionPlanner
import ch.brickinventoryapp.dataremote.token.TokenParts
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.TrustCipher
import kotlinx.coroutines.CoroutineScope
import javax.inject.Provider

/** The device stores over one DataStore and the shared mirror, wired as Hilt does. */
class TestDevice(ctx: Context, dataStore: DataStore<Preferences>, cipher: TrustCipher) {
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
fun testTokenParts(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    device: TestDevice,
    scope: CoroutineScope,
    lockWipe: LockWipe = LockWipe(),
    lock: DeviceLock = DeviceLock { false },
): TokenParts = TokenParts(dataStore, vault, device.vault, device.trust, scope, lockWipe, lock)

/** The facade over [this] parts; without [redemption] a server switch schedules no job. */
fun TokenParts.store(redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} }): TokenStore =
    TokenStore(this, redemption)

/** A TokenStore over [testTokenParts]; a test of redemption passes its own [redemption]. */
fun testTokenStore(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    device: TestDevice,
    scope: CoroutineScope,
    lockWipe: LockWipe = LockWipe(),
    lock: DeviceLock = DeviceLock { false },
    redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} },
): TokenStore = testTokenParts(dataStore, vault, device, scope, lockWipe, lock).store(redemption)

/** The sign-out on the device as Hilt binds it (TokenModule.provideSessionEnd), for the cleanup tests above. */
val TokenParts.sessionEnd: SessionEnd get() = writer

/** Every key the token store keeps the username under (plain, encrypted, secret): a sign-out leaves none. */
val usernameKeys: List<Preferences.Key<String>>
    get() = listOf(TokenStore.USERNAME, TokenStore.USERNAME_ENC, TokenStore.USERNAME_SECRET)
