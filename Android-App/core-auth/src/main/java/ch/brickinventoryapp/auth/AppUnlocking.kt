package ch.brickinventoryapp.auth

import android.app.KeyguardManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.getSystemService
import androidx.fragment.app.FragmentActivity
import java.security.PublicKey
import java.security.Signature

/**
 * Fingerprint or screen lock, bound to a dedicated Keystore key: only its signature lifts the
 * lock ([AppUnlocking]), not the callback alone. Without a screen lock there is no such key and
 * nothing to ask; then it just continues.
 */
public fun unlockWithDevicesLock(activity: FragmentActivity, title: String, subtitle: String, next: () -> Unit) {
    if (activity.getSystemService<KeyguardManager>()?.isDeviceSecure != true) return next()
    // Since minSdk 30 the key can authorize both (KeystoreKey).
    val info = BiometricPrompt.PromptInfo.Builder().setTitle(title).setSubtitle(subtitle)
        .setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL).build()
    AppUnlocking(AppLockKey) { signature, response ->
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) =
                response(result.cryptoObject?.signature)
        }
        BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
            .authenticate(info, BiometricPrompt.CryptoObject(signature))
    }.unlock(next)
}

/** What the app lock needs from the Keystore; the test provides a software key for it. */
internal interface UnlockKey {
    fun signature(): Signature
    fun public(): PublicKey
    fun discard()
}

/**
 * The app lock only lifts after a crypto operation: the signature released by the prompt must sign a fresh random
 * number matching the public key — a hooked-up success callback without a real release fails at sign(). If it can't
 * sign (key invalid in the meantime), a new one is created and exactly one more follow-up question.
 */
internal class AppUnlocking(
    private val key: UnlockKey,
    private val question: (Signature, (Signature?) -> Unit) -> Unit,
) {
    private val approval = StepApproval(key::public)

    fun unlock(next: () -> Unit) = attempts(next, again = true)

    private fun attempts(next: () -> Unit, again: Boolean) {
        // Without a key, the app stays locked; the button on the lock screen asks again.
        val signature = runCatching { key.signature() }.getOrNull() ?: return
        question(signature) { released ->
            when {
                approval.applies(released) -> next()
                released != null && again -> {
                    runCatching { key.discard() }
                    attempts(next, again = false)
                }
            }
        }
    }
}
