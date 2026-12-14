package ch.brickinventoryapp.uiauth

import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.findActivity
import ch.brickinventoryapp.ui.util.LocalSdkLevel

/**
 * With the app lock turned on, the app overview shows no preview thumbnail: it otherwise showed exactly what
 * the lock is meant to hide, even with „hide preview“ off. From Android 13 onward only the thumbnail,
 * screenshots stay allowed; below that it only works with FLAG_SECURE via the counter of [PrivacyShield].
 */
@Composable
public fun AppOverviewProtection(lock: AppLock) {
    val minutes by lock.minutes.collectAsStateWithLifecycle()
    if (minutes <= 0) return
    if (LocalSdkLevel.current < Build.VERSION_CODES.TIRAMISU) {
        PrivacyShield(coverage = false)
        return
    }
    val activity = LocalContext.current.findActivity() ?: return
    DisposableEffect(activity) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(false)
        onDispose { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(true) }
    }
}
