package ch.brickinventoryapp.app

import android.app.KeyguardManager
import android.content.Context
import android.content.SharedPreferences
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.core.content.edit
import ch.brickinventoryapp.auth.AppLock
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey

/**
 * The app lock per device, synchronous because the first frame depends on it; sign-out leaves it. The values
 * are sealed with a Keystore HMAC ([seal]): an edited file (backup restore, root) breaks the seal and a
 * broken seal locks; only the app lock key's signature opens it again.
 */
internal class AppLockStore(context: Context, private val seal: LockSeal = KeystoreLockSeal) : AppLock.Store {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** Checked once per instance; the file does not change under a running process. */
    private var checked = false

    private fun checkSeal() {
        if (checked) return
        checked = true
        val stored = prefs.getString(SEAL, null)
        // Never sealed on this device (fresh install or update): take over once, as before.
        if (stored == null && !seal.exists()) return reseal()
        val expected = sealOf()
        if (expected != null && stored != null && MessageDigest.isEqual(expected.toByteArray(), stored.toByteArray())) return
        // Tampered: locked, and a lock that was switched off comes back with the default.
        val minutes = prefs.getInt(MINUTES, 0)
        prefs.edit(commit = true) {
            putBoolean(LOCKED, true)
            if (minutes == 0 && secured()) putInt(MINUTES, AppLock.DEFAULT_MINUTES)
        }
        reseal()
    }

    private fun state(): String = listOf(
        prefs.getInt(MINUTES, -1),
        prefs.getLong(SINCE, -1L),
        prefs.getInt(START, -1),
        prefs.getBoolean(LOCKED, false),
    ).joinToString("|", prefix = "v1|")

    private fun sealOf(): String? = seal.mac(state().toByteArray(Charsets.UTF_8))?.let { Base64.getEncoder().encodeToString(it) }

    // Without a usable key no seal: the next start then counts the state as tampered and locks.
    private fun reseal() = prefs.edit(commit = true) {
        val newValue = sealOf()
        if (newValue == null) remove(SEAL) else putString(SEAL, newValue)
    }

    private fun write(change: SharedPreferences.Editor.() -> Unit) {
        checkSeal()
        prefs.edit(commit = true, action = change)
        reseal()
    }

    /** Set once on first read (the AppLock default) so that a later update changes nothing. */
    override fun minutes(): Int {
        checkSeal()
        if (!prefs.contains(MINUTES)) write { putInt(MINUTES, AppLock.default(newInstalled(), secured())) }
        return prefs.getInt(MINUTES, 0)
    }

    // Equal times mean: never updated, so this installation is the first.
    private fun newInstalled(): Boolean = runCatching {
        app.packageManager.getPackageInfo(app.packageName, 0).let { it.firstInstallTime == it.lastUpdateTime }
    }.getOrDefault(false)

    private fun secured(): Boolean = app.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true

    override fun setMinutes(minutes: Int) = write { putInt(MINUTES, minutes) }
    override fun backgroundSince(): Long? {
        checkSeal()
        return prefs.getLong(SINCE, -1L).takeIf { it >= 0 }
    }
    override fun rememberBackground(since: Long?) = write { if (since == null) remove(SINCE) else putLong(SINCE, since) }
    override fun backgroundStart(): Int? {
        checkSeal()
        return prefs.getInt(START, -1).takeIf { it >= 0 }
    }
    override fun rememberBackgroundStart(start: Int?) = write { if (start == null) remove(START) else putInt(START, start) }
    override fun locked(): Boolean {
        checkSeal()
        return prefs.getBoolean(LOCKED, false)
    }

    // commit instead of apply: a process end right afterwards must not lose the lock.
    override fun setLocked(on: Boolean) = write { putBoolean(LOCKED, on) }

    private companion object {
        const val FILE = LegacyNames.APP_LOCK_FILE
        const val MINUTES = LegacyNames.APP_LOCK_MINUTES
        const val SINCE = LegacyNames.APP_LOCK_BACKGROUND_SINCE
        const val LOCKED = LegacyNames.APP_LOCK_LOCKED
        const val START = LegacyNames.APP_LOCK_BACKGROUND_BOOT
        const val SEAL = LegacyNames.APP_LOCK_SEAL
    }
}

/** The HMAC over the lock state; on the device in the Keystore, in the test in software. */
internal interface LockSeal {
    /** null if the key cannot work right now. */
    fun mac(data: ByteArray): ByteArray?

    /** Was a seal key ever created here? Without one the state of an older version is taken over. */
    fun exists(): Boolean
}

/**
 * Without user authentication: onStop writes the background time without asking anyone.
 * The key never leaves the Keystore, so a copied or edited file cannot be sealed anew.
 */
internal object KeystoreLockSeal : LockSeal {
    private const val ALIAS = LegacyNames.APP_LOCK_SEAL_ALIAS
    private const val KEYSTORE = "AndroidKeyStore"

    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    override fun exists(): Boolean = runCatching { keystore().containsAlias(ALIAS) }.getOrDefault(true)

    override fun mac(data: ByteArray): ByteArray? = runCatching {
        val key = keystore().getKey(ALIAS, null) as? SecretKey ?: create()
        Mac.getInstance("HmacSHA256").run {
            init(key)
            doFinal(data)
        }
    }.getOrNull()

    private fun create(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, KEYSTORE).run {
        init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN).build())
        generateKey()
    }
}

/** How often the device was booted; null where the system does not provide the counter. */
internal fun devicesStarts(context: Context): Int? =
    runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrNull()
