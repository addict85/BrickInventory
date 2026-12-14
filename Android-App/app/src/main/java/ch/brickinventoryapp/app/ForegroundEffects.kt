package ch.brickinventoryapp.app

import android.content.Context
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import ch.brickinventoryapp.app.widget.CollectionWidget
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.DevicesStepProtection
import ch.brickinventoryapp.dataapi.alarm.PriceAlertRepository
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.util.AppLog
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
) : DefaultLifecycleObserver {
    override fun onStart(owner: LifecycleOwner) {
        appLock.inForeground()
        redrawWidget(owner)
        // Asked on coming to the front, not only in the hourly job; the server's mark prevents duplicate notifications.
        owner.lifecycleScope.launch {
            catchUnlessCancelled { priceAlarms.pass() }
                .onFailure { AppLog.warning("PriceAlert", "Fetch on open failed", it) }
        }
    }

    override fun onStop(owner: LifecycleOwner) {
        stepGuard.forgetNow()
        appLock.inBackground()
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
