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
import kotlinx.coroutines.CoroutineDispatcher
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
 * Strong biometrics or the device credential. Confirmed is only what the Keystore releases and the server accepts
 * ([StepFlow]); without a device key ([StepAction.lockWithoutKey]) only the screen lock. [subtitle] comes from
 * outside because below Android 13 the activity carries the system language.
 */
public class DevicesStepProtection(
    private val activity: FragmentActivity,
    /** Where the attested key is generated: seconds of Keystore work, never on the main thread. */
    private val keystore: CoroutineDispatcher,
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
    public fun bindToServer() {
        if (activity.getSystemService<KeyguardManager>()?.isDeviceSecure != true) return
        activity.lifecycleScope.launch {
            when (val a = KeyBinding(binding, DevicesKey, keystore).bind()) {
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
            withoutLock.question(reason) {
                deadline.confirmed()
                next()
            }
            return
        }
        // Without a bound key, no proceeding except where the server needs none (StepFlow.confirmWithoutKey):
        // a fallback to the bare follow-up question would be exactly the path a hooked-up callback opens.
        val signature = runCatching { DevicesKey.signature() }.getOrNull()
        activity.lifecycleScope.launch {
            val a = if (signature == null) {
                flow.confirmWithoutKey(action) { unlockWithoutKey(reason) }
            } else {
                flow.confirm(action) { unlock(reason, signature) }
            }
            when (a) {
                StepFlow.Verdict.Next -> {
                    deadline.confirmed()
                    next()
                }
                StepFlow.Verdict.Cancelled -> Unit
                StepFlow.Verdict.NoKey -> noKey()
                is StepFlow.Verdict.Rejected -> declined(a.message)
            }
        }
    }

    /** The signature released by the Keystore; null on cancellation or a lock error. */
    private suspend fun unlock(reason: String, signature: Signature): Signature? =
        prompt(reason, BiometricPrompt.CryptoObject(signature)) { it.cryptoObject?.signature }

    /** Only the screen lock, without a Keystore key: for steps the server opens without one. */
    private suspend fun unlockWithoutKey(reason: String): Boolean = prompt(reason, null) { true } ?: false

    private suspend fun <T> prompt(
        reason: String,
        crypto: BiometricPrompt.CryptoObject?,
        result: (BiometricPrompt.AuthenticationResult) -> T?,
    ): T? = suspendCancellableCoroutine { next ->
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) {
                if (next.isActive) next.resume(result(r))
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
        val p = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
        if (crypto == null) p.authenticate(info) else p.authenticate(info, crypto)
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
