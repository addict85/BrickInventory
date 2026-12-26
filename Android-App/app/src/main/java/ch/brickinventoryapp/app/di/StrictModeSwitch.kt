package ch.brickinventoryapp.app.di

import android.app.Activity
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import ch.brickinventoryapp.auth.StrictMode
import ch.brickinventoryapp.auth.UnlockTexts
import ch.brickinventoryapp.auth.unlockWithDevicesLock
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.StrictLock
import dagger.hilt.android.scopes.ActivityScoped
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/**
 * Settings' switch for [StrictLock]. Both directions ask for the fingerprint or screen lock first: that
 * authentication is what lets the time-bound Keystore key wrap or unwrap the store key right after.
 */
@ActivityScoped
internal class StrictModeSwitch @Inject constructor(
    private val activity: Activity,
    private val strict: StrictLock,
    private val store: StoreKey,
    private val enrollment: EnrollmentWatch,
    private val appLanguage: LocalizedLanguage,
    @Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : StrictMode {
    private val _enabled = MutableStateFlow(strict.enabled())
    override val enabled: StateFlow<Boolean> = _enabled.asStateFlow()

    private val _offered = MutableStateFlow(strict.offerPending())
    override val offered: StateFlow<Boolean> = _offered.asStateFlow()

    override fun answerOffer(turnOn: Boolean) {
        strict.offerAnswered()
        _offered.value = false
        if (turnOn) request(true)
    }

    override fun request(on: Boolean) {
        if (on == _enabled.value) return
        val host = activity as FragmentActivity
        val texts = appLanguage.localizedContext(activity)
        val prompt = UnlockTexts(
            texts.getString(R.string.app_lock_strict),
            texts.getString(R.string.step_subtitle),
            texts.getString(R.string.app_lock_new_key),
        )
        unlockWithDevicesLock(host, enrollment, prompt) {
            host.lifecycleScope.launch {
                withContext(io) {
                    catchUnlessCancelled { if (on) strict.turnOn(store) else strict.turnOff(store) }
                        .onFailure { AppLog.warning("StrictLock", "Mode not switched", it) }
                }
                _enabled.value = strict.enabled()
            }
        }
    }
}
