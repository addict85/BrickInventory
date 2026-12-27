package ch.brickinventoryapp.app

import android.content.Context
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import ch.brickinventoryapp.app.widget.CollectionWidget
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.auth.DevicesStepProtection
import ch.brickinventoryapp.auth.StrictDataState
import ch.brickinventoryapp.dataapi.alarm.PriceAlertRepository
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * What the activity does on coming to the front and leaving it, in one observer instead of spread over its
 * callbacks: onStart, because onCreate does not run when returning from the background.
 */
internal class ForegroundEffects @Inject constructor(
    @ApplicationContext private val ctx: Context,
    private val appLock: AppLock,
    private val stepGuard: DevicesStepProtection,
    private val priceAlarms: PriceAlertRepository,
    private val strict: StrictDataState,
    private val lockWipe: LockWipe,
    private val appPin: AppPinMode,
    private val enrollment: EnrollmentWatch,
) : DefaultLifecycleObserver {
    override fun onStart(owner: LifecycleOwner) {
        appLock.inForeground()
        // A finger added since the last confirmation has to be answered for with the screen lock, deadline or not.
        if (appLock.minutes.value > 0 && enrollment.changed()) appLock.lockNow()
        // Strict mode: no authentication within the key's time means the data stays shut until the app lock opens.
        if (strict.enabled()) {
            if (strict.locked()) appLock.lockNow() else if (!appLock.locked.value) lockWipe.restore()
        }
        redrawWidget(owner)
        // Asked on coming to the front, not only in the periodic job; the server's mark prevents duplicate notifications.
        owner.lifecycleScope.launch {
            catchUnlessCancelled { priceAlarms.pass() }
                .onFailure { AppLog.warning("PriceAlert", "Fetch on open failed", it) }
        }
    }

    override fun onStop(owner: LifecycleOwner) {
        stepGuard.forgetNow()
        appLock.inBackground()
        // The keys leave memory with the app: reopening needs the time-bound key, i.e. a recent authentication.
        if (strict.enabled()) lockWipe.wipe()
        // Without a screen lock the PIN is the lock: leaving the app closes the data until it is entered again.
        appPin.lockNow()
        redrawWidget(owner)
    }

    /** The app lock just opened: in strict mode that authentication also reopens the data. */
    fun afterUnlock(owner: LifecycleOwner) {
        if (strict.enabled()) lockWipe.restore()
        redrawWidget(owner)
    }

    /** The widget hides its amounts depending on the app lock (AppLock.hiddenWidget); it redraws only when prompted. */
    fun redrawWidget(owner: LifecycleOwner) {
        owner.lifecycleScope.launch {
            catchUnlessCancelled { CollectionWidget().updateAll(ctx) }
                .onFailure { AppLog.warning("Widget", "Redraw failed", it) }
        }
    }
}
