package ch.brickinventoryapp.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.ProviderException
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Encryption for the bearer token. The token opens an account on the server and expires
 * at the latest after TOKEN_MAX_DURATION_DAYS (core-data), earlier when unused.
 */

/** Where the keys live: on the device the AndroidKeyStore, in the test a bundle in memory. */
internal interface Keychain {
    fun fetch(alias: String): SecretKey?
    fun generate(alias: String, onlyUnlocked: Boolean): SecretKey
    fun delete(alias: String)
}

internal object AndroidKeychain : Keychain {
    private const val KEYSTORE = "AndroidKeyStore"

    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    override fun fetch(alias: String): SecretKey? = (keystore().getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.secretKey

    override fun generate(alias: String, onlyUnlocked: Boolean): SecretKey = generateVaultKey(alias, onlyUnlocked) { spec ->
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec) }.generateKey()
    }

    override fun delete(alias: String) = keystore().deleteEntry(alias)
}

/**
 * The Android Keystore implementation. Format `a1:` Base64(IV ‖ ciphertext) with AAD; older ciphertexts without
 * `a1:` stay readable and count as [stale]. [alias]: the local stores wrap their key under their own (StoreKey).
 */
internal class KeystoreTokenVault(
    private val alias: String = ALIAS,
    /** setUnlockedDeviceRequired: token and stores (UnlockVault), not trust (pins). */
    private val onlyUnlocked: Boolean = false,
    /** Legacy data: read-only. A missing key means „gone“; a new one could never open something old. */
    private val readOnly: Boolean = false,
    private val keychain: Keychain = AndroidKeychain,
    /** Whether the device has a screen lock (KeyguardManager.isDeviceSecure). */
    private val deviceSecure: () -> Boolean = { true },
) : TokenEncryption {

    /**
     * Only ever generated with the unlocked condition, never through the fallback below: a key here is known
     * to be strong, which the one under [alias] cannot prove (the Keystore does not report the condition).
     */
    private val lockedAlias = alias + LOCKED_SUFFIX

    private fun key(): SecretKey? =
        keychain.fetch(alias) ?: if (readOnly) null else create()

    /** With a screen lock an [onlyUnlocked] vault writes only under [lockedAlias]; otherwise as before. */
    private fun writeKey(): Pair<String, SecretKey> =
        if (onlyUnlocked && deviceSecure()) {
            PREFIX_LOCKED to (keychain.fetch(lockedAlias) ?: keychain.generate(lockedAlias, onlyUnlocked = true))
        } else {
            PREFIX_AAD to checkNotNull(key())
        }

    // Android 12–14 refuses the unlocked condition without a screen lock ("System error").
    // Such a device is never locked, so the condition protects nothing there; without the
    // fallback nobody without a lock could sign in. With a lock a failure stays a failure.
    private fun create(): SecretKey =
        try {
            keychain.generate(alias, onlyUnlocked)
        } catch (e: ProviderException) {
            if (!onlyUnlocked || deviceSecure()) throw e
            keychain.generate(alias, onlyUnlocked = false)
        }

    override fun encrypt(plaintext: String): String = encryptBytes(plaintext.toByteArray(Charsets.UTF_8))

    override fun encryptBytes(plaintext: ByteArray): String {
        check(!readOnly) { "Legacy vault does not encrypt" }
        val (prefix, k) = writeKey()
        val c = Cipher.getInstance(TRANSFORMATION)
        c.init(Cipher.ENCRYPT_MODE, k)
        c.updateAAD(AAD)
        val secret = c.doFinal(plaintext)
        return prefix + Base64.getEncoder().encodeToString(c.iv + secret)
    }

    /** For callers who only know „readable or not“; a locked Keystore also reads as null here. */
    override fun decrypt(saved: String): String? = (open(saved) as? VaultFinding.Readable)?.plaintext

    // If the key is missing, the ciphertext is gone (null). KeyStoreException, ProviderException
    // and similar during startup, on the other hand, count as temporary (vaultErrorPermanent).
    override fun open(saved: String): VaultFinding = openWithRetry {
        decryptRaw(saved)?.let { b -> String(b, Charsets.UTF_8).also { b.fill(0) } }
    }

    override fun openBytes(saved: String): ByteArray? = openBytesWithRetry { decryptRaw(saved) }

    private fun decryptRaw(saved: String): ByteArray? {
        val locked = saved.startsWith(PREFIX_LOCKED)
        val withAad = locked || saved.startsWith(PREFIX_AAD)
        val raw = Base64.getDecoder().decode(saved.removePrefix(PREFIX_LOCKED).removePrefix(PREFIX_AAD))
        val k = if (locked) keychain.fetch(lockedAlias) else key()
        if (raw.size <= IV_LENGTH || k == null) return null
        val c = Cipher.getInstance(TRANSFORMATION)
        c.init(Cipher.DECRYPT_MODE, k, GCMParameterSpec(GCM_TAG_BITS, raw, 0, IV_LENGTH))
        if (withAad) c.updateAAD(AAD)
        return c.doFinal(raw, IV_LENGTH, raw.size - IV_LENGTH)
    }

    // A key made without a lock may lack the condition; once the device has a lock, the start
    // (LegacyTokenTakeover, StoreKey) re-encrypts under [lockedAlias] and drops the old alias.
    override fun stale(saved: String): Boolean = when {
        saved.startsWith(PREFIX_LOCKED) -> false
        !saved.startsWith(PREFIX_AAD) -> true
        else -> onlyUnlocked && deviceSecure()
    }

    override fun forgetLegacyStock() {
        if (onlyUnlocked && keychain.fetch(lockedAlias) != null) keychain.delete(alias)
    }

    override fun forgetNow() {
        keychain.delete(alias)
        keychain.delete(lockedAlias)
    }

    companion object {
        private const val ALIAS = "brickinventory_auth_token"

        /** Its own alias: an existing key does not take on the condition retroactively. */
        const val ALIAS_UNLOCKED = LegacyNames.TOKEN_ALIAS_UNLOCKED
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val IV_LENGTH = 12      // GCM-Standard
        private const val GCM_TAG_BITS = 128

        /** Base64 doesn't know a colon. Whoever strips `a1:` fails on the AAD, instead of reading it as legacy data. */
        private const val PREFIX_AAD = "a1:"

        /** Like [PREFIX_AAD], under the key of [lockedAlias]. */
        private const val PREFIX_LOCKED = "l1:"
        private const val LOCKED_SUFFIX = LegacyNames.LOCKED_ALIAS_SUFFIX
        private val AAD = "token".toByteArray(Charsets.UTF_8)
    }
}

/**
 * StrongBox (a dedicated security chip) first: the key stays protected even with a compromised TEE. Without a chip
 * the attempt throws (StrongBoxUnavailableException is a ProviderException) and the TEE takes over. Both attempts
 * carry the same unlocked condition; [generate] is the Keystore on the device and a recorder in the test.
 */
internal fun generateVaultKey(alias: String, onlyUnlocked: Boolean, generate: (KeyGenParameterSpec) -> SecretKey): SecretKey {
    try {
        return generate(vaultSpec(alias, onlyUnlocked).setIsStrongBoxBacked(true).build())
    } catch (_: ProviderException) {
        // No chip: carry on without it.
    }
    return generate(vaultSpec(alias, onlyUnlocked).build())
}

/**
 * No user authentication: outbox, price alert and sign-out order run without a
 * user. [onlyUnlocked] locks the key as long as the device is locked; whatever
 * is then waiting in the background is described in readToken and redemptionStep.
 */
internal fun vaultSpec(alias: String, onlyUnlocked: Boolean): KeyGenParameterSpec.Builder =
    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setUnlockedDeviceRequired(onlyUnlocked)
