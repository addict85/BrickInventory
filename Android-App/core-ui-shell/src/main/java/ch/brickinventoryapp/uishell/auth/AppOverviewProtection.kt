package ch.brickinventoryapp.uishell.auth

import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.ui.components.HiddenInRecents
import ch.brickinventoryapp.ui.components.PrivacyShield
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
    HiddenInRecents()
}
