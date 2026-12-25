package ch.brickinventoryapp.app.di

import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.PinOutcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.AppPin
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.state.session.SessionRepository
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * [AppPin] behind the UI's [AppPinMode]. One per process: the lock screen, settings and the foreground observer
 * must see the same state. PBKDF2 and the re-wrap run on IO; the last wrong try erases the stores at once and signs
 * out, so the token does not outlive the data it opened.
 */
@Singleton
internal class AppPinSwitch @Inject constructor(
    private val pin: AppPin,
    private val store: StoreKey,
    private val lockWipe: LockWipe,
    private val session: SessionRepository,
    @Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : AppPinMode {
    private val _enabled = MutableStateFlow(pin.enabled())
    override val enabled: StateFlow<Boolean> = _enabled.asStateFlow()

    private val _locked = MutableStateFlow(pin.locked())
    override val locked: StateFlow<Boolean> = _locked.asStateFlow()

    override suspend fun unlock(pin: String): PinOutcome = step {
        this.pin.unlock(pin, ::erase).also { if (it == PinOutcome.Ok) lockWipe.restore() }
    }

    override suspend fun turnOn(pin: String, repeated: String): PinOutcome = step { this.pin.turnOn(pin, repeated, store) }

    override suspend fun turnOff(pin: String): PinOutcome = step { this.pin.turnOff(pin, store, ::erase) }

    override fun lockNow() {
        if (!pin.enabled()) return
        lockWipe.wipe()
        refresh()
    }

    private suspend fun step(action: () -> PinOutcome): PinOutcome = withContext(io) {
        try {
            action()
        } finally {
            refresh()
        }
    }

    private fun refresh() {
        _enabled.value = pin.enabled()
        _locked.value = pin.locked()
    }

    /** Crypto-shredding first (synchronous), then the sign-out with its server call. */
    private fun erase() {
        catchUnlessCancelled { store.renew() }.onFailure { AppLog.warning("AppPin", "Store not renewed", it) }
        session.logout()
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object AppPinModule {
    @Provides
    fun appPinMode(switch: AppPinSwitch): AppPinMode = switch
}
