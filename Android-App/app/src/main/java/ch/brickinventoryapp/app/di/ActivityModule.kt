package ch.brickinventoryapp.app.di

import android.app.Activity
import android.content.Context
import android.widget.Toast
import androidx.fragment.app.FragmentActivity
import ch.brickinventoryapp.app.AppLockStore
import ch.brickinventoryapp.app.devicesStarts
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.auth.DevicesStepProtection
import ch.brickinventoryapp.auth.StrictMode
import ch.brickinventoryapp.auth.Uptime
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uishell.auth.AppLocks
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.components.ActivityComponent
import dagger.hilt.android.qualifiers.ActivityContext
import dagger.hilt.android.scopes.ActivityScoped
import kotlinx.coroutines.CoroutineDispatcher
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

/**
 * App lock and step guard per activity, as Hilt builds them: the lock's state lives in its
 * sealed store, so a recreated activity sees the same lock; the guard needs the activity
 * for the biometric prompt and its toasts.
 */
@Module
@InstallIn(ActivityComponent::class)
internal object ActivityModule {

    @Provides
    @ActivityScoped
    fun appLockStore(@ActivityContext context: Context): AppLock.Store = AppLockStore(context)

    @Provides
    @ActivityScoped
    fun appLock(
        store: AppLock.Store,
        @ActivityContext context: Context,
        guard: DevicesStepProtection,
        appLanguage: LocalizedLanguage,
        uptime: Uptime,
        process: ProcessFront,
    ): AppLock = AppLock(
        uptime::elapsed,
        store,
        process::first,
        confirmWeaker = { next -> guard.confirm(appLanguage.localizedContext(context).getString(R.string.app_lock_title), next) },
    ) { devicesStarts(context) }

    @Provides
    fun strictMode(switch: StrictModeSwitch): StrictMode = switch

    @Provides
    @ActivityScoped
    fun appLocks(lock: AppLock, strict: StrictMode, pin: AppPinMode): AppLocks = AppLocks(lock, strict, pin)

    /** Toasts in the app language: below Android 13 the activity carries the system's. */
    @Provides
    @ActivityScoped
    fun stepGuard(
        activity: Activity,
        binding: StepBinding,
        appLanguage: LocalizedLanguage,
        @Dispatcher(BrickDispatchers.Default) compute: CoroutineDispatcher,
        uptime: Uptime,
        enrollment: EnrollmentWatch,
    ): DevicesStepProtection {
        fun text(id: Int) = appLanguage.localizedContext(activity).getString(id)
        fun toast(text: String) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()
        return DevicesStepProtection(
            activity as FragmentActivity,
            compute,
            noKey = { toast(text(R.string.step_no_key)) },
            binding = binding,
            // The server's sentence says what to do (sign in again, set up a screen lock).
            declined = { message -> toast(message ?: text(R.string.step_server_error)) },
            withoutAttestation = { toast(text(R.string.step_without_attestation)) },
            uptime = uptime,
            enrollment = enrollment,
        ) { credentialOnly -> text(stepSubtitle(credentialOnly)) }
    }
}

/** After a new fingerprint the prompt says why it asks for the screen lock instead. */
internal fun stepSubtitle(credentialOnly: Boolean): Int = if (credentialOnly) R.string.app_lock_new_key else R.string.step_subtitle

/** Whether this process has been in front yet; an activity cannot know, it comes and goes within one. */
@Singleton
internal class ProcessFront @Inject constructor() {
    private val seen = AtomicBoolean(false)

    fun first(): Boolean = seen.compareAndSet(false, true)
}
