package ch.brickinventoryapp.security

import android.app.KeyguardManager
import android.content.Context
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.io.File
import javax.inject.Singleton

/** The app's vaults and keys; the Keystore implementations stay in this module. */
@Module
@InstallIn(SingletonComponent::class)
internal object SecurityModule {

    /**
     * Provide token encryption as an interface, not as a concrete class: the implementation needs the Android
     * Keystore and only runs on a device. Bound tightly to it, the takeover logic of TokenStore could not be
     * tested on the JVM.
     */
    @Provides
    @Singleton
    fun provideTokenEncryption(@ApplicationContext context: Context): TokenEncryption =
        UnlockVault(
            KeystoreTokenVault(KeystoreTokenVault.ALIAS_UNLOCKED, onlyUnlocked = true, deviceSecure = secure(context)),
            KeystoreTokenVault(readOnly = true),
        )

    private fun secure(context: Context): () -> Boolean = {
        context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true
    }

    /**
     * Guest credentials of received shares under their own key: the account's sign-out drops the token key,
     * and a share is not the account's. Unlocked only, like the token.
     */
    @Provides
    @Singleton
    @GuestVault
    fun provideGuestVault(@ApplicationContext context: Context): TokenEncryption =
        KeystoreTokenVault(ALIAS_GUEST, onlyUnlocked = true, deviceSecure = secure(context))

    /** As an interface: the Keystore exists only on a device, tests sign with a software key. */
    @Provides
    @Singleton
    fun provideRequestKey(): RequestKeyStore = KeystoreRequestKey()

    /** One key per received share; as an interface for the same reason as the request key. */
    @Provides
    @Singleton
    fun provideGuestKeys(): GuestKeys = KeystoreGuestKeys()

    /** Locked here means: the token's key (UnlockVault) or, in strict mode or behind the PIN, the store key releases nothing. */
    @Provides
    @Singleton
    fun provideDeviceLock(@ApplicationContext context: Context, strict: StrictLock, pin: AppPin): DeviceLock {
        val guard = context.getSystemService(KeyguardManager::class.java)
        return DeviceLock { guard?.isDeviceLocked == true || strict.locked() || pin.locked() }
    }

    /** One per process: app lock, step guard and strict lock must agree on when the screen lock has confirmed. */
    @Provides
    @Singleton
    fun provideEnrollmentWatch(@ApplicationContext context: Context): EnrollmentWatch =
        BiometricEnrollment(File(context.noBackupFilesDir, "enrollment_watch"), KeystoreEnrollmentKey(context))

    /** Settled here, before the store key's provider can create a key under the wrong mode. */
    @Provides
    @Singleton
    fun provideStrictLock(@ApplicationContext context: Context, enrollment: EnrollmentWatch): StrictLock =
        StrictLock(File(context.noBackupFilesDir, "strict_lock"), WatchedKey(AndroidAuthBoundKey, enrollment)).also { strict ->
            catchUnlessCancelled {
                strict.settleDefault(freshInstall(context), secure(context)(), File(context.noBackupFilesDir, STORE_KEY_FILE).isFile)
            }.onFailure { AppLog.warning("StrictLock", "Default not settled", it) }
        }

    // Equal times mean: never updated, so this installation is the first (AppLockStore decides the same way).
    private fun freshInstall(context: Context): Boolean = catchUnlessCancelled {
        context.packageManager.getPackageInfo(context.packageName, 0).let { it.firstInstallTime == it.lastUpdateTime }
    }.getOrDefault(false)

    /**
     * The key of the local stores (inventory, purchase prices, outbox); wrapped like the token
     * under an alias that only works unlocked. The outbox doesn't need its own: sending
     * only happens with the token anyway, and that too only opens unlocked.
     */
    @Provides
    @Singleton
    fun provideStoreKey(@ApplicationContext context: Context, lockWipe: LockWipe, strict: StrictLock, pin: AppPin): StoreKey =
        StoreKey(
            File(context.noBackupFilesDir, STORE_KEY_FILE),
            PinVault(
                StrictVault(
                    UnlockVault(
                        KeystoreTokenVault(ALIAS_STORE_UNLOCKED, onlyUnlocked = true, deviceSecure = secure(context)),
                        KeystoreTokenVault(ALIAS_STORE, readOnly = true),
                    ),
                    strict,
                ),
                pin,
            ),
        ).also { lockWipe.register(it::forgetInMemory) }

    /**
     * Two keys that survive sign-out. The one for pins and the user-CA switch works even locked: every TLS connection
     * asks it, including one from a background revocation. Address, name, widget and orders sit under the second one,
     * which only works unlocked; only whoever opens the token needs it, and that too only opens unlocked.
     */
    @Provides
    @Singleton
    fun provideTrustCipher(@ApplicationContext context: Context, lockWipe: LockWipe): TrustCipher {
        val key = StoreKey(
            File(context.noBackupFilesDir, LegacyNames.TRUST_KEY_FILE),
            KeystoreTokenVault(LegacyNames.TRUST_ALIAS),
        )
        val info = StoreKey(
            File(context.noBackupFilesDir, LegacyNames.DETAILS_KEY_FILE),
            KeystoreTokenVault(ALIAS_DETAILS, onlyUnlocked = true, deviceSecure = secure(context)),
        )
        // The pins' key stays: TLS needs it locked too, and it reveals no account.
        lockWipe.register(info::forgetInMemory)
        return TrustCipher(info = { info.forTarget(LegacyNames.DETAILS_PURPOSE) }) { key.forTarget(LegacyNames.TRUST_PURPOSE) }
    }

    @Provides
    @Singleton
    fun certificateQuestion(): CertificateQuestion = CertificateQuestion()

    private const val STORE_KEY_FILE = LegacyNames.STORE_KEY_FILE
    private const val ALIAS_GUEST = "brickinventory_share_guest"
    private const val ALIAS_STORE = LegacyNames.STORE_ALIAS
    private const val ALIAS_DETAILS = LegacyNames.DETAILS_ALIAS

    /** Its own alias: an existing key does not take on the condition retroactively. */
    private const val ALIAS_STORE_UNLOCKED = LegacyNames.STORE_ALIAS_UNLOCKED
}
