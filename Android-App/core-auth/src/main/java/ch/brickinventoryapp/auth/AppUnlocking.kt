package ch.brickinventoryapp.auth

import android.app.KeyguardManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.getSystemService
import androidx.fragment.app.FragmentActivity
import ch.brickinventoryapp.model.util.EnrollmentWatch
import java.security.PublicKey
import java.security.Signature

/**
 * Fingerprint or screen lock, bound to a dedicated Keystore key: only its signature lifts the
 * lock ([AppUnlocking]), not the callback alone. Without a screen lock there is no such key and
 * nothing to ask; then it just continues.
 */
public fun unlockWithDevicesLock(activity: FragmentActivity, enrollment: EnrollmentWatch, texts: UnlockTexts, next: () -> Unit) {
    if (activity.getSystemService<KeyguardManager>()?.isDeviceSecure != true) return next()
    AppUnlocking(WatchedUnlockKey(AppLockKey, enrollment)) { signature, credentialOnly, response ->
        // Since minSdk 30 the key can authorize both (KeystoreKey); a fresh one only the screen lock.
        val info = BiometricPrompt.PromptInfo.Builder().setTitle(texts.title)
            .setSubtitle(if (credentialOnly) texts.newKey else texts.subtitle)
            .setAllowedAuthenticators(if (credentialOnly) DEVICE_CREDENTIAL else BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
            .build()
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) =
                response(result.cryptoObject?.signature)
        }
        BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
            .authenticate(info, BiometricPrompt.CryptoObject(signature))
    }.unlock(next)
}

/** The prompt's lines; [newKey] says why a fresh key asks for the screen lock instead of the fingerprint. */
public class UnlockTexts(public val title: String, public val subtitle: String, public val newKey: String)

/** What the app lock needs from the Keystore; the test provides a software key for it. */
internal interface UnlockKey {
    fun signature(): Signature
    fun public(): PublicKey
    fun discard()

    /** Only the screen lock opens now, not yet a fingerprint: a fresh key, or a new enrolment. */
    fun credentialOnly(): Boolean

    /** After the screen lock opened it: from now on biometrics count again. */
    fun renew()
}

/**
 * [key], asking for the screen lock also after a new enrolment. The key first, then [EnrollmentWatch.confirmed]: if
 * the key cannot be renewed, the next unlock asks for the screen lock again.
 */
internal class WatchedUnlockKey(private val key: UnlockKey, private val enrollment: EnrollmentWatch) : UnlockKey by key {
    override fun credentialOnly(): Boolean = enrollment.changed() || key.credentialOnly()
    override fun renew() {
        key.renew()
        enrollment.confirmed()
    }
}

/**
 * The app lock only lifts after a crypto operation: the signature released by the prompt must sign a fresh random
 * number matching the public key — a hooked-up success callback without a real release fails at sign(). If it can't
 * sign (key invalid in the meantime), a new one is created and exactly one more follow-up question. A fresh key and
 * a new enrolment ask for the screen lock once: a finger added since the last unlock must not open the app unasked.
 */
internal class AppUnlocking(
    private val key: UnlockKey,
    /** The prompt for [Signature]; the flag asks for the screen lock only. */
    private val question: (Signature, Boolean, (Signature?) -> Unit) -> Unit,
) {
    private val approval = StepApproval(key::public)

    fun unlock(next: () -> Unit) = attempts(next, again = true)

    private fun attempts(next: () -> Unit, again: Boolean) {
        // Without a key, the app stays locked; the button on the lock screen asks again.
        val signature = runCatching { key.signature() }.getOrNull() ?: return
        val credentialOnly = runCatching { key.credentialOnly() }.getOrDefault(false)
        question(signature, credentialOnly) { released ->
            when {
                approval.applies(released) -> {
                    if (credentialOnly) {
                        runCatching { key.renew() }
                    }
                    next()
                }
                released != null && again -> {
                    runCatching { key.discard() }
                    attempts(next, again = false)
                }
            }
        }
    }
}
