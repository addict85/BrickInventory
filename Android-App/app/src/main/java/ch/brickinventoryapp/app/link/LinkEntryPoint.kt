package ch.brickinventoryapp.app.link

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import ch.brickinventoryapp.app.MainActivity
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.state.ui.LinkInbox
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

/**
 * Entry for `brickinventory://` links and the launcher shortcuts. Exported because browsers and the launcher
 * start it; it reads only the link's Uri, checks it against [AppLink.parse] and hands MainActivity no data.
 */
@AndroidEntryPoint
class LinkEntryPoint : ComponentActivity() {
    @Inject lateinit var inbox: LinkInbox

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        startActivity(forwardLink(this, intent, inbox))
        finish()
    }
}

/** An unknown or malformed link still starts the app, just without a target. */
internal fun forwardLink(ctx: Context, arrival: Intent?, inbox: LinkInbox): Intent {
    if (arrival?.action == Intent.ACTION_VIEW) inbox.put(AppLink.parse(arrival.dataString))
    return appStart(ctx)
}

/**
 * NEW_TASK with CLEAR_TOP|SINGLE_TOP: the entries have no task affinity, so a running app gets onNewIntent()
 * in its own task instead of a second instance.
 */
internal fun appStart(ctx: Context): Intent = Intent(ctx, MainActivity::class.java).addFlags(
    Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
)
