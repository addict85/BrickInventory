package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.SessionRepository
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/**
 * What the scaffold shows along its bottom edge: the app's one snackbar and the bar of changes
 * that still wait for the server. Both are notices about work elsewhere, read by MainActivity only.
 */
class ScaffoldNotices @Inject constructor(
    private val messages: MessageChannel,
    private val outboxNotifier: OutboxNotifier,
) {
    val snackbar = messages.message

    /** Changes stored offline that still need to reach the server — for the bar in the scaffold. */
    val pending: StateFlow<Int> = outboxNotifier.pending

    /** The list behind the bar: what waits, and dropping one change with „Änderung verworfen“. */
    val waiting = outboxNotifier.waiting

    suspend fun discard(id: Long) {
        if (outboxNotifier.discard(id)) messages.show(Message.Resource(R.string.outbox_discarded))
    }

    fun acknowledge() { messages.acknowledge() }
}

/**
 * The screens the app demands before anything else: replacing a starting password and setting
 * up the second factor that admin rights require. MainActivity shows them instead of the app.
 */
class MandatorySteps @Inject constructor(
    passwordRequired: PasswordRequired,
    secondFactorRequired: SecondFactorRequired,
    private val sessionService: SessionRepository,
) {
    val startPasswordNeeded: StateFlow<Boolean> = passwordRequired.needed

    val secondFactorNeeded: StateFlow<Boolean> = secondFactorRequired.needed

    fun secondFactorConfigured() = sessionService.secondFactorConfigured()
}
