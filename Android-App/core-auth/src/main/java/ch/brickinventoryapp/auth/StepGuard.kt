package ch.brickinventoryapp.auth

import android.app.KeyguardManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.getSystemService
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.model.util.EnrollmentWatch
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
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
 * The screen lock as the step guard sees it: whether the device has one, and the prompt with or without a
 * Keystore signature. An interface so the guard's decisions run in a unit test without BiometricPrompt.
 */
public interface ScreenLock {
    public fun secure(): Boolean

    /** The signature released by the Keystore; null on cancellation or a lock error. */
    public suspend fun unlock(reason: String, signature: Signature): Signature?

    /** Only the screen lock, without a Keystore key: for steps the server opens without one. */
    public suspend fun unlockWithoutKey(reason: String): Boolean
}

/**
 * Strong biometrics or the device credential. Confirmed is only what the Keystore releases and the server accepts
 * ([StepFlow]); without a device key ([StepAction.lockWithoutKey]) only the screen lock. Lock, key, scope and
 * [uptime] come in from outside, so each path is a unit test; the activity constructor below wires the device.
 */
public class DevicesStepProtection(
    private val lock: ScreenLock,
    private val key: StepKey,
    /** The activity's lifecycle: a prompt or binding that outlives it would touch a dead window. */
    private val scope: CoroutineScope,
    /** Where the attested key is generated: seconds of Keystore work, never on the main thread. */
    private val keystore: CoroutineDispatcher,
    private val uptime: Uptime,
    private val binding: StepBinding = StepBinding.WITHOUT,
    private val noKey: () -> Unit = {},
    /** The server rejected it; null: no response. */
    private val declined: (message: String?) -> Unit = {},
    /** The device cannot generate a key with attestation; sensitive steps then only work in the web app. */
    private val withoutAttestation: () -> Unit = {},
) : StepGuard {
    /** The device: BiometricPrompt on [activity], the Keystore key, the activity's lifecycle scope. */
    public constructor(
        activity: FragmentActivity,
        keystore: CoroutineDispatcher,
        noKey: () -> Unit = {},
        binding: StepBinding = StepBinding.WITHOUT,
        declined: (message: String?) -> Unit = {},
        withoutAttestation: () -> Unit = {},
        uptime: Uptime = Uptime.Device,
        enrollment: EnrollmentWatch,
        // Below Android 13 the activity carries the system language, so the caller supplies the text.
        subtitle: (credentialOnly: Boolean) -> String,
    ) : this(
        BiometricScreenLock(activity, enrollment, subtitle), DevicesKey, activity.lifecycleScope, keystore, uptime, binding, noKey,
        declined, withoutAttestation
    )

    // Per action: the release on the server also applies only to one.
    private val deadlines = mutableMapOf<StepAction, ConfirmationDeadline>()
    private val flow = StepFlow(binding, StepApproval(key::public))

    /** The follow-up question without a screen lock; the activity shows it as a dialog. */
    public val withoutLock: WithoutLock = WithoutLock()

    /** On leaving the app (MainActivity.onStop): asked again afterwards. */
    public fun forgetNow(): Unit = deadlines.values.forEach(ConfirmationDeadline::forgetNow)

    /** After signing in: only then does the server accept the key ([KeyBinding]). */
    public fun bindToServer() {
        if (!lock.secure()) return
        scope.launch {
            when (val a = KeyBinding(binding, key, keystore).bind()) {
                KeyBinding.Verdict.Bound -> Unit
                KeyBinding.Verdict.WithoutAttestation -> withoutAttestation()
                is KeyBinding.Verdict.Rejected -> a.message?.let(declined)
            }
        }
    }

    override fun confirm(reason: String, next: () -> Unit): Unit = confirm(reason, StepAction.LOCAL, next)

    override fun confirm(reason: String, action: StepAction, next: () -> Unit) {
        val deadline = deadlines.getOrPut(action) { ConfirmationDeadline(clock = uptime::elapsed) }
        if (deadline.applies()) {
            next()
            return
        }
        if (!lock.secure()) {
            withoutLock.question(reason) {
                deadline.confirmed()
                next()
            }
            return
        }
        // Without a bound key, no proceeding except where the server needs none (StepFlow.confirmWithoutKey):
        // a fallback to the bare follow-up question would be exactly the path a hooked-up callback opens.
        val signature = runCatching { key.signature() }.getOrNull()
        scope.launch {
            val a = if (signature == null) {
                flow.confirmWithoutKey(action) { lock.unlockWithoutKey(reason) }
            } else {
                flow.confirm(action) { lock.unlock(reason, signature) }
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
}

/** Strong biometrics or the device credential on [activity], after a new enrolment only the latter; [subtitle] in the app's language. */
internal class BiometricScreenLock(
    private val activity: FragmentActivity,
    private val enrollment: EnrollmentWatch,
    private val subtitle: (credentialOnly: Boolean) -> String,
) : ScreenLock {
    override fun secure(): Boolean = activity.getSystemService<KeyguardManager>()?.isDeviceSecure == true

    override suspend fun unlock(reason: String, signature: Signature): Signature? =
        prompt(reason, BiometricPrompt.CryptoObject(signature)) { it.cryptoObject?.signature }

    override suspend fun unlockWithoutKey(reason: String): Boolean = prompt(reason, null) { true } ?: false

    private suspend fun <T> prompt(
        reason: String,
        crypto: BiometricPrompt.CryptoObject?,
        result: (BiometricPrompt.AuthenticationResult) -> T?,
    ): T? = suspendCancellableCoroutine { next ->
        val credentialOnly = enrollment.changed()
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) {
                if (credentialOnly) runCatching { enrollment.confirmed() }
                if (next.isActive) next.resume(result(r))
            }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                if (next.isActive) next.resume(null)
            }
        }
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(reason)
            .setSubtitle(subtitle(credentialOnly))
            // Since minSdk 30 always strong biometrics or the screen lock, never class-2 face;
            // the Keystore key can release for both (DevicesKey).
            .setAllowedAuthenticators(if (credentialOnly) DEVICE_CREDENTIAL else BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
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
