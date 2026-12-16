package ch.brickinventoryapp.ui.components

import android.app.Activity
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.util.LocalSdkLevel

/**
 * No thumbnail of the app in the overview while this is composed, from Android 13 on; screenshots stay allowed.
 * Counted per window like [PrivacyShield], so the app lock and a screen of its own don't lift each other's.
 */
@Composable
public fun HiddenInRecents() {
    if (LocalSdkLevel.current < Build.VERSION_CODES.TIRAMISU) return
    val activity = LocalContext.current.findActivity() ?: return
    DisposableEffect(activity) {
        hide(activity, +1)
        onDispose { hide(activity, -1) }
    }
}

private fun hide(activity: Activity, step: Int) {
    val decor = activity.window?.decorView ?: return
    val before = decor.getTag(R.id.recents_hidden_count) as? Int ?: 0
    val after = (before + step).coerceAtLeast(0)
    decor.setTag(R.id.recents_hidden_count, after)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    if (before == 0 && after > 0) activity.setRecentsScreenshotEnabled(false)
    if (before > 0 && after == 0) activity.setRecentsScreenshotEnabled(true)
}
