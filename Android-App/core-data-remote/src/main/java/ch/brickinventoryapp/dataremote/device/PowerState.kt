package ch.brickinventoryapp.dataremote.device

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.PowerManager
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Whether the battery has room for work nobody waits for. The same threshold as WorkManager's „battery not low“, asked
 * directly: the warm-up runs in the app's process, where such a constraint does not reach.
 */
@Singleton
public class PowerState internal constructor(private val allows: () -> Boolean) {
    @Inject public constructor(@ApplicationContext context: Context) : this({ measure(context) })

    public fun allowsExtras(): Boolean = allows()

    internal companion object {
        /** Below this share the system itself calls the battery low. */
        private const val LOW_PERCENT = 15

        fun measure(context: Context): Boolean {
            if (context.getSystemService(PowerManager::class.java)?.isPowerSaveMode == true) return false
            // A sticky broadcast: no receiver, only the last state. Without one (no battery) nothing speaks against it.
            val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return true
            if (battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0) return true
            val scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 0)
            return scale <= 0 || battery.getIntExtra(BatteryManager.EXTRA_LEVEL, scale) * 100 / scale > LOW_PERCENT
        }
    }
}
