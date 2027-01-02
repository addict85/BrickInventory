package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.LogoutPath
import ch.brickinventoryapp.dataapi.session.ServerLogout
import ch.brickinventoryapp.dataapi.session.SessionCleanup
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.LogoutProcess
import ch.brickinventoryapp.state.session.Session
import javax.inject.Inject

/**
 * The order of signing out: first the server revokes the token (on a
 * server change that's still the old server), then the data layer cleans up the device,
 * and finally widget, session and scope clear their state. Edits not sent yet are settled before
 * all that: only while signed in is it known whose they are.
 */
public class Logout @Inject constructor(
    private val cleanup: SessionCleanup,
    private val logoutHook: LogoutHook,
    private val session: Session,
    private val viewport: Scope,
    private val logoutState: ServerLogout,
    private val edits: OutboxState,
    private val messages: MessageChannel,
) : LogoutProcess {
    /** Reports whether the server revokes the token only later (from the queue). */
    override suspend fun execute(guestShares: GuestShares, unsent: UnsentEdits): LogoutPath? {
        catchUnlessCancelled { settle(unsent) }
        val gone = if (session.state.value.isLoggedIn) logoutState.atServer() else null
        cleanup.cleanUp(guestShares)
        // Otherwise the widget would keep showing the signed-out account's numbers.
        catchUnlessCancelled { logoutHook.loggedOut() }
        session.loggedOut()
        viewport.reset()
        return gone
    }

    override suspend fun finishOpen(): Unit = cleanup.finishOpen()

    /** What stays is named: otherwise nobody would know that signing in again sends it. */
    private suspend fun settle(unsent: UnsentEdits) {
        if (unsent == UnsentEdits.DROP) return edits.giveUpUnsent()
        val kept = edits.unsent()
        if (kept > 0) messages.show(Message.Quantity(R.plurals.logout_unsent_kept, kept))
    }
}
