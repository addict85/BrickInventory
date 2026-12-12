package ch.brickinventoryapp.app

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import ch.brickinventoryapp.app.link.appStart
import ch.brickinventoryapp.dataapi.alarm.PRICE_ALERT_SET_EXTRA
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.state.ui.LinkInbox
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

/**
 * The only way a notification opens a set. Not exported: only the own PendingIntent reaches it, a foreign app
 * gets a SecurityException. It stores the target in the process and starts the app without extras; the
 * exported MainActivity reads none.
 */
@AndroidEntryPoint
class MessageEntryPoint : ComponentActivity() {
    @Inject lateinit var inbox: LinkInbox

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        startActivity(forwardMessage(this, intent, inbox))
        finish()
    }
}

/** Store the notification's set and build the app's start (see [appStart]). */
internal fun forwardMessage(ctx: Context, arrival: Intent?, inbox: LinkInbox): Intent {
    inbox.put(AppLink.setDetail(arrival?.getStringExtra(PRICE_ALERT_SET_EXTRA)))
    return appStart(ctx)
}
