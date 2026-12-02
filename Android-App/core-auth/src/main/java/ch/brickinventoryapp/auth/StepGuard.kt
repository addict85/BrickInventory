package ch.brickinventoryapp.auth

import android.app.KeyguardManager
import android.os.SystemClock
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.getSystemService
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.step.StepBinding
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.security.Signature
import kotlin.coroutines.resume

/**
 * Asks for the screen lock before a sensitive step (voucher PIN, recovery codes, management):
 * whoever briefly holds the unlocked phone shouldn't get further there. [next] only runs after
 * confirmation.
 */
public fun interface StepGuard {
    public fun confirm(reason: String, next: () -> Unit)

    /** For a step the server checks: the confirmation only applies there to [action]. */
    public fun confirm(reason: String, action: StepAction, next: () -> Unit): Unit = confirm(reason, next)
}

/** The same protection, always for [action]: this keeps calls with two arguments bound to the server. */
public fun StepGuard.forTarget(action: StepAction): StepGuard {
    val basis = this
    return StepGuard { reason, next -> basis.confirm(reason, action, next) }
}

/**
 * Strong biometrics, otherwise the device's PIN, pattern or password. Confirmed is only what the Keystore
 * releases and, for a [StepAction] with an identifier, what the server accepts with the signature over its
 * challenge ([StepFlow]). Without a lock [withoutLock] warns instead of letting it through silently.
 * [subtitle] comes from outside: below Android 13 the activity carries the system language, not the app's.
 */
public class DevicesStepProtection(
    private val activity: FragmentActivity,
    private val noKey: () -> Unit = {},
    private val binding: StepBinding = StepBinding.WITHOUT,
    /** The server rejected it; null: no response. */
    private val declined: (message: String?) -> Unit = {},
    /** The device cannot generate a key with attestation; sensitive steps then only work in the web app. */
    private val withoutAttestation: () -> Unit = {},
    private val subtitle: () -> String,
) : StepGuard {
    // Per action: the release on the server also applies only to one.
    private val deadlines = mutableMapOf<StepAction, ConfirmationDeadline>()
    private val flow = StepFlow(binding, StepApproval(DevicesKey::public))

    /** The follow-up question without a screen lock; the activity shows it as a dialog. */
    public val withoutLock: WithoutLock = WithoutLock()

    /** On leaving the app (MainActivity.onStop): asked again afterwards. */
    public fun forgetNow(): Unit = deadlines.values.forEach(ConfirmationDeadline::forgetNow)

    /** After signing in: only then does the server accept the key ([KeyBinding]). */
    public fun bindAnServer() {
        if (activity.getSystemService<KeyguardManager>()?.isDeviceSecure != true) return
        activity.lifecycleScope.launch {
            when (val a = KeyBinding(binding, DevicesKey).bind()) {
                KeyBinding.Verdict.Bound -> Unit
                KeyBinding.Verdict.WithoutAttestation -> withoutAttestation()
                is KeyBinding.Verdict.Rejected -> a.message?.let(declined)
            }
        }
    }

    override fun confirm(reason: String, next: () -> Unit): Unit = confirm(reason, StepAction.LOCAL, next)

    override fun confirm(reason: String, action: StepAction, next: () -> Unit) {
        val deadline = deadlines.getOrPut(action) { ConfirmationDeadline(clock = SystemClock::elapsedRealtime) }
        if (deadline.applies()) {
            next()
            return
        }
        if (activity.getSystemService<KeyguardManager>()?.isDeviceSecure != true) {
            withoutLock.question(reason) { deadline.confirmed(); next() }
            return
        }
        // Without a bound key, no proceeding: a fallback to the bare follow-up question
        // would be exactly the path a hooked-up callback opens.
        val signature = runCatching { DevicesKey.signature() }.getOrNull() ?: return noKey()
        activity.lifecycleScope.launch {
            when (val a = flow.confirm(action) { unlock(reason, signature) }) {
                StepFlow.Verdict.Next -> { deadline.confirmed(); next() }
                StepFlow.Verdict.Cancelled -> Unit
                is StepFlow.Verdict.Rejected -> declined(a.message)
            }
        }
    }

    /** The signature released by the Keystore; null on cancellation or a lock error. */
    private suspend fun unlock(reason: String, signature: Signature): Signature? = suspendCancellableCoroutine { next ->
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                if (next.isActive) next.resume(result.cryptoObject?.signature)
            }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                if (next.isActive) next.resume(null)
            }
        }
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(reason)
            .setSubtitle(subtitle())
            // Since minSdk 30 always strong biometrics or the screen lock, never class-2 face;
            // the Keystore key can release for both (DevicesKey).
            .setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
            .build()
        BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
            .authenticate(info, BiometricPrompt.CryptoObject(signature))
    }
}

/**
 * A step that waits without a screen lock: whoever uses a device without a lock should know that
 * PIN, codes and management are open to anyone who briefly has the phone. A yes counts as a
 * confirmation until the deadline.
 */
public class WithoutLock {
    public class Waiting(public val reason: String, public val next: () -> Unit)

    private val _waiting = MutableStateFlow<Waiting?>(null)
    public val waiting: StateFlow<Waiting?> = _waiting.asStateFlow()

    public fun question(reason: String, next: () -> Unit) {
        _waiting.value = Waiting(reason, next)
    }

    public fun proceed() {
        val w = _waiting.value ?: return
        _waiting.value = null
        w.next()
    }

    public fun cancel() {
        _waiting.value = null
    }
}
