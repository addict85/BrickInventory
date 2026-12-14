package ch.brickinventoryapp.ui.components

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.Window
import android.view.WindowManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import ch.brickinventoryapp.resources.R

/**
 * No screenshot, no recording and no preview thumbnail in the app overview, as long as
 * this screen is up — for voucher number and PIN.
 */
@Composable
public fun PrivacyShield(coverage: Boolean = true) {
    if (coverage) OverlayGuard()
    val view = LocalView.current
    val activity = LocalContext.current.findActivity()
    DisposableEffect(view, activity) {
        // A dialog has its own window and only takes over FLAG_SECURE from the window below it
        // on its next rebuild. So both apply immediately, and both are counted.
        val window = listOfNotNull(activity?.window, (view.parent as? DialogWindowProvider)?.window).distinct()
        window.forEach(::secure)
        onDispose { window.forEach(::giveFree) }
    }
}

private fun protectedCount(f: Window) = f.decorView.getTag(R.id.privacy_shield_count) as? Int ?: 0

private fun secure(f: Window) {
    if (protectedCount(f) == 0) f.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    f.decorView.setTag(R.id.privacy_shield_count, protectedCount(f) + 1)
}

private fun giveFree(f: Window) {
    val rest = protectedCount(f) - 1
    f.decorView.setTag(R.id.privacy_shield_count, rest)
    if (rest <= 0) f.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
}

/** The activity behind a Compose context, through its wrappers; null in a preview. */
public fun Context.findActivity(): Activity? {
    var c: Context = this
    while (c is ContextWrapper) {
        if (c is Activity) return c
        c = c.baseContext
    }
    return null
}
