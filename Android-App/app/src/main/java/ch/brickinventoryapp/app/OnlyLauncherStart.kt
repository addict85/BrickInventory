package ch.brickinventoryapp.app

import android.content.Intent
import android.os.Bundle
import androidx.fragment.app.FragmentActivity

/**
 * Base of the exported MainActivity: any app can start it and the NavHost reads deep links from the intent, so extras
 * and data are dropped first; notifications come via MessageEntryPoint. FragmentActivity for BiometricPrompt.
 */
abstract class OnlyLauncherStart : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        removeForeignDetails(intent)
        super.onCreate(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        removeForeignDetails(intent)
        super.onNewIntent(intent)
    }
}

internal fun removeForeignDetails(intent: Intent?) {
    intent ?: return
    intent.replaceExtras(null as Bundle?)
    intent.data = null
    intent.clipData = null
}
