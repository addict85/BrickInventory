package ch.brickinventoryapp.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import java.io.File
import java.io.IOException
import java.security.InvalidKeyException
import java.security.KeyStore
import java.util.Base64
import javax.crypto.BadPaddingException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

/**
 * A Keystore key that only works for [StrictLock.TIMEOUT_SECONDS] after the user authenticated
 * (fingerprint or screen lock, also the device's own unlock). As an interface: the JVM test has no
 * Keystore and simulates „authenticated“ with a flag.
 */
public interface AuthBoundKey {
    public fun exists(): Boolean

    /** Needs a secure screen lock; replaces an existing key. */
    public fun create()
    public fun delete()

    /** Throws [UserNotAuthenticatedException] while no authentication is recent enough. */
    public fun cipher(mode: Int, iv: ByteArray?): Cipher
}

internal object AndroidAuthBoundKey : AuthBoundKey {
    private const val ALIAS = "brickinventory_store_strict"

    private fun keystore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    override fun exists(): Boolean = keystore().containsAlias(ALIAS)

    override fun create() {
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(strictSpec(ALIAS))
        gen.generateKey()
    }

    override fun delete() = keystore().deleteEntry(ALIAS)

    override fun cipher(mode: Int, iv: ByteArray?): Cipher {
        val key = (keystore().getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
            ?: throw KeyPermanentlyInvalidatedException("strict key missing")
        return Cipher.getInstance(TRANSFORMATION).apply { init(mode, key, iv?.let { GCMParameterSpec(TAG_BITS, it) }) }
    }
}

/** [key], counting as not authenticated while [enrollment] waits for the screen lock: a new finger opens no data. */
internal class WatchedKey(private val key: AuthBoundKey, private val enrollment: EnrollmentWatch) : AuthBoundKey by key {
    override fun cipher(mode: Int, iv: ByteArray?): Cipher {
        if (enrollment.changed()) throw UserNotAuthenticatedException("new biometric enrolment")
        return key.cipher(mode, iv)
    }
}

/**
 * The strict key's conditions. A new fingerprint does not invalidate it, because it also accepts the screen lock;
 * [WatchedKey] keeps it shut then until the screen lock confirms. Removing the screen lock does invalidate it:
 * StrictLock renews it, the local stock and outbox are gone and the app reloads.
 */
internal fun strictSpec(alias: String): KeyGenParameterSpec =
    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setUserAuthenticationRequired(true)
        .setUserAuthenticationParameters(
            StrictLock.TIMEOUT_SECONDS,
            KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
        )
        .setUnlockedDeviceRequired(true)
        .build()

/**
 * Strict mode: the store key (database, files) additionally sits under [AuthBoundKey], so the app lock also locks
 * the data instead of only the screen; background work (outbox, price alert, widget) then waits for the next
 * authentication. On by default for a fresh install with a screen lock ([settleDefault]). [flag] says which mode new
 * wrappings use; a wrapping already under the strict key needs an authentication to be read, so deleting the flag
 * weakens nothing.
 */
public class StrictLock(
    private val flag: File,
    private val key: AuthBoundKey = AndroidAuthBoundKey,
    /** Whether the default was settled, and whether an existing install still gets the offer. */
    private val choice: File = File(flag.parentFile, flag.name + "_choice"),
) {
    public fun enabled(): Boolean = flag.isFile

    /**
     * Settles the mode once per installation, before the store key is first read. A fresh install with a screen lock
     * starts strict while no store key exists: nothing needs re-wrapping, so no authentication is needed now. An
     * existing install keeps its choice and gets the offer once; without a screen lock nothing is decided yet.
     */
    public fun settleDefault(freshInstall: Boolean, deviceSecure: Boolean, storeExists: Boolean) {
        if (choice.isFile || !deviceSecure && !enabled()) return
        // The Keystore throws provider errors of several kinds while creating; any of them means: offer instead.
        val started = enabled() || freshInstall && !storeExists && catchUnlessCancelled {
            key.create()
            flag.parentFile?.mkdirs()
            flag.writeText("1")
        }.onFailure { AppLog.warning("StrictLock", "Strict default not set", it) }.isSuccess
        choice.parentFile?.mkdirs()
        choice.writeText(if (started) DECIDED else OFFER)
    }

    /** An existing install that has neither chosen nor been asked yet. */
    public fun offerPending(): Boolean = !enabled() && choice.isFile && choice.readText() == OFFER

    /** The offer was answered either way; it does not come back. */
    public fun offerAnswered() {
        choice.parentFile?.mkdirs()
        choice.writeText(DECIDED)
    }

    /** Enabled and no authentication within [TIMEOUT_SECONDS]: whatever needs the store key waits. */
    public fun locked(): Boolean = enabled() && !usable()

    private fun usable(): Boolean = try {
        key.cipher(Cipher.ENCRYPT_MODE, null)
        true
    } catch (_: KeyPermanentlyInvalidatedException) {
        key.renew()
        false
    } catch (_: UserNotAuthenticatedException) {
        false
    } catch (_: InvalidKeyException) {
        false
    }

    internal fun seal(inner: String): String {
        val c = try {
            key.cipher(Cipher.ENCRYPT_MODE, null)
        } catch (_: KeyPermanentlyInvalidatedException) {
            key.renew()
            key.cipher(Cipher.ENCRYPT_MODE, null)
        }
        c.updateAAD(AAD)
        val secret = c.doFinal(inner.toByteArray(Charsets.UTF_8))
        return PREFIX + Base64.getEncoder().encodeToString(c.iv + secret)
    }

    /** The inner wrapping, null if gone (key invalidated); [IOException] while not authenticated. */
    internal fun open(saved: String): String? {
        val raw = Base64.getDecoder().decode(saved.removePrefix(PREFIX))
        if (raw.size <= IV_LENGTH) return null
        val c = try {
            key.cipher(Cipher.DECRYPT_MODE, raw.copyOfRange(0, IV_LENGTH))
        } catch (_: KeyPermanentlyInvalidatedException) {
            return null
        } catch (e: UserNotAuthenticatedException) {
            throw IOException(VAULT_NOT_READY, e)
        }
        c.updateAAD(AAD)
        return try {
            String(c.doFinal(raw, IV_LENGTH, raw.size - IV_LENGTH), Charsets.UTF_8)
        } catch (_: BadPaddingException) {
            null
        }
    }

    /**
     * Turns the mode on and re-wraps [store] under it. The caller has just authenticated; without that the
     * re-wrap fails, and the mode stays off.
     */
    public fun turnOn(store: StoreKey) {
        if (enabled()) return
        key.create()
        flag.parentFile?.mkdirs()
        flag.writeText("1")
        try {
            store.rewrap()
        } catch (e: IOException) {
            flag.delete()
            key.delete()
            throw e
        }
    }

    /** Reads the strict wrapping (needs a fresh authentication) and writes it without; only then the key goes. */
    public fun turnOff(store: StoreKey) {
        if (!enabled()) return
        flag.delete()
        try {
            store.rewrap()
        } catch (e: IOException) {
            flag.writeText("1")
            throw e
        }
        key.delete()
    }

    public companion object {
        /** How long one authentication opens the key: enough to open the database after unlocking. */
        public const val TIMEOUT_SECONDS: Int = 60
        internal const val PREFIX = "s1:"
        private const val DECIDED = "decided"
        private const val OFFER = "offer"
        private val AAD = "strict".toByteArray(Charsets.UTF_8)
    }
}

/** [inner] with the strict layer on top while [StrictLock.enabled]; legacy wrappings stay readable. */
public class StrictVault(
    private val inner: TokenEncryption,
    private val strict: StrictLock,
) : TokenEncryption {
    override fun encrypt(plaintext: String): String = layer(inner.encrypt(plaintext))

    override fun encryptBytes(plaintext: ByteArray): String = layer(inner.encryptBytes(plaintext))

    private fun layer(wrapped: String): String = if (strict.enabled()) strict.seal(wrapped) else wrapped

    override fun decrypt(saved: String): String? = (open(saved) as? VaultFinding.Readable)?.plaintext

    override fun open(saved: String): VaultFinding {
        if (!saved.startsWith(StrictLock.PREFIX)) return inner.open(saved)
        val unwrapped = try {
            strict.open(saved)
        } catch (_: IOException) {
            return VaultFinding.LockedState
        }
        return unwrapped?.let(inner::open) ?: VaultFinding.Gone
    }

    override fun openBytes(saved: String): ByteArray? {
        if (!saved.startsWith(StrictLock.PREFIX)) return inner.openBytes(saved)
        return strict.open(saved)?.let(inner::openBytes)
    }

    // A wrapping in the other mode counts as stale: StoreKey re-wraps it on the next readable access.
    override fun stale(saved: String): Boolean {
        val sealed = saved.startsWith(StrictLock.PREFIX)
        if (sealed != strict.enabled()) return true
        return !sealed && inner.stale(saved)
    }

    override fun forgetLegacyStock(): Unit = inner.forgetLegacyStock()

    override fun forgetNow(): Unit = inner.forgetNow()
}

private const val TRANSFORMATION = "AES/GCM/NoPadding"
private const val IV_LENGTH = 12
private const val TAG_BITS = 128

/** The screen lock was removed or replaced and with it the key: the mode stays on with a fresh key; what it sealed counts as gone. */
private fun AuthBoundKey.renew() {
    delete()
    create()
}
