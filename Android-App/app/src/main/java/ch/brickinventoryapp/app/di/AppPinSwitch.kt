package ch.brickinventoryapp.app.di

import android.app.Application
import android.content.Context
import ch.brickinventoryapp.app.devicesStarts
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.auth.Uptime
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.dataremote.di.Scopes
import ch.brickinventoryapp.dataremote.redemption.QueuedLogout
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.PinOutcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.AppPin
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.state.session.SessionRepository
import dagger.Lazy
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/**
 * [AppPin] behind the UI's [AppPinMode]. One per process: the lock screen, settings and the foreground observer
 * must see the same state. PBKDF2 and the re-wrap run on IO; the last wrong try erases the stores and the session
 * ([erase]) before the PIN goes, so nobody gets behind the lock while anything is left there.
 */
@Singleton
internal class AppPinSwitch @Inject constructor(
    private val pin: AppPin,
    private val store: StoreKey,
    private val lockWipe: LockWipe,
    private val signOut: QueuedLogout,
    private val session: SessionRepository,
    @Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : AppPinMode {
    private val erasing = Mutex()

    private val _enabled = MutableStateFlow(pin.enabled())
    override val enabled: StateFlow<Boolean> = _enabled.asStateFlow()

    private val _locked = MutableStateFlow(pin.locked())
    override val locked: StateFlow<Boolean> = _locked.asStateFlow()

    override suspend fun unlock(pin: String): PinOutcome = step {
        this.pin.unlock(pin).also { if (it == PinOutcome.Ok) lockWipe.restore() }
    }

    override suspend fun turnOn(pin: String, repeated: String): PinOutcome = step { this.pin.turnOn(pin, repeated, store) }

    override suspend fun turnOff(pin: String): PinOutcome = step { this.pin.turnOff(pin, store) }

    /** An erase the last process did not finish; until it has, the app shows only the PIN screen. */
    suspend fun finishErase() {
        withContext(io) { erase() }
    }

    override fun lockNow() {
        if (!pin.enabled()) return
        lockWipe.wipe()
        refresh()
    }

    private suspend fun step(action: () -> PinOutcome): PinOutcome = withContext(io) {
        try {
            action().also { if (it == PinOutcome.Exhausted) erase() }
        } finally {
            refresh()
        }
    }

    private fun refresh() {
        _enabled.value = pin.enabled()
        _locked.value = pin.locked()
    }

    /**
     * Shreds the store key and drops the token without waiting for the server, then the rest of the sign-out. The PIN
     * goes last: a process end or a failure before leaves the app locked, and the next start or try goes on here.
     */
    private suspend fun erase() = withContext(NonCancellable) {
        erasing.withLock {
            if (!pin.exhausted()) return@withLock
            catchUnlessCancelled {
                // Without the PIN's key first: renew() must not seal the new store key under a PIN that goes.
                pin.dropKey()
                store.renew()
                signOut.run()
                session.logout(unsent = UnsentEdits.DROP).join()
                pin.forget()
            }.onFailure { AppLog.warning("AppPin", "Not everything erased, still locked", it) }
            refresh()
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object AppPinModule {
    @Provides
    fun appPinMode(switch: AppPinSwitch): AppPinMode = switch

    /**
     * The PIN key leaves memory with the other secrets: the stores wait for the PIN again. Here and not in
     * core-security, because the monotonic clock and the boot counter are the app's.
     */
    @Provides
    @Singleton
    fun appPin(@ApplicationContext context: Context, lockWipe: LockWipe, uptime: Uptime): AppPin =
        AppPin(File(context.noBackupFilesDir, "app_pin"), uptime::elapsed, { devicesStarts(context) })
            .also { lockWipe.register(it::dropKey) }
}

/** Finishes in the background what [AppPinSwitch.finishErase] finds; a start without a UI (worker, widget) too. */
internal class PinEraseStart @Inject constructor(
    private val scopes: Scopes,
    private val pin: Lazy<AppPinSwitch>,
) : StartStep {
    override fun run(app: Application) {
        scopes.application.launch(scopes.io) { pin.get().finishErase() }
    }
}
