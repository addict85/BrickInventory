package ch.brickinventoryapp.security

import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import java.io.File
import java.security.InvalidKeyException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator

/** The Keystore key behind [BiometricEnrollment]; a test invalidates its own without a device. */
internal interface EnrollmentKey {
    /** Is a strong biometric enrolled? Without one the key cannot be made. */
    fun enrolled(): Boolean

    /** Replaces an existing key. */
    fun create()
    fun delete()

    /** The enrolment changed since [create], or the key is gone. */
    fun invalidated(): Boolean
}

/**
 * [EnrollmentWatch] over a key only biometrics could open: the Keystore invalidates it on every new enrolment, which
 * it does not do for the app's real keys, because those also accept the screen lock. [state] remembers whether one
 * was enrolled at all, so that the first fingerprint counts as new too.
 */
internal class BiometricEnrollment(private val state: File, private val key: EnrollmentKey) : EnrollmentWatch {
    @Synchronized
    override fun changed(): Boolean = when (state.takeIf { it.isFile }?.readText()) {
        WATCHED -> key.invalidated()
        NONE -> key.enrolled()
        // First run, or the key could not be made last time: today's enrolment is the baseline.
        else -> false.also { confirmed() }
    }

    @Synchronized
    override fun confirmed() {
        state.parentFile?.mkdirs()
        if (!key.enrolled()) {
            key.delete()
            state.writeText(NONE)
            return
        }
        // Without its key the watch would report a change forever; it rather starts over at the next check.
        catchUnlessCancelled {
            key.create()
            state.writeText(WATCHED)
        }.onFailure {
            AppLog.warning("Enrollment", "Watch key not made", it)
            state.delete()
        }
    }

    private companion object {
        const val WATCHED = "watched"
        const val NONE = "none"
    }
}

internal class KeystoreEnrollmentKey(private val context: Context) : EnrollmentKey {
    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    override fun enrolled(): Boolean = context.getSystemService(BiometricManager::class.java)
        ?.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

    override fun create() {
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
            init(enrollmentSpec(ALIAS))
            generateKey()
        }
    }

    override fun delete() = keystore().deleteEntry(ALIAS)

    // init asks nobody: a key per use only wants its authentication for doFinal, an invalidated one already refuses here.
    override fun invalidated(): Boolean {
        val key = (keystore().getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey ?: return true
        return try {
            Cipher.getInstance("AES/GCM/NoPadding").init(Cipher.ENCRYPT_MODE, key)
            false
        } catch (_: InvalidKeyException) {
            true
        }
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "brickinventory_enrollment_watch"
    }
}

/** Biometrics alone: only without the screen lock as a second way does the Keystore honour the invalidation. */
internal fun enrollmentSpec(alias: String): KeyGenParameterSpec =
    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setUserAuthenticationRequired(true)
        .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        .setInvalidatedByBiometricEnrollment(true)
        .build()
