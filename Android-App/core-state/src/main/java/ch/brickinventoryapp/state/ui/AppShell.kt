package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.stock.Baseline.WaitingChange
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.SessionRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/**
 * What the scaffold shows along its bottom edge: the app's one snackbar and the bar of changes
 * that still wait for the server. Both are notices about work elsewhere, read by MainActivity only.
 */
public class ScaffoldNotices @Inject constructor(
    private val messages: MessageChannel,
    private val outboxNotifier: OutboxNotifier,
) {
    public val snackbar: StateFlow<Message?> = messages.message

    /** Changes stored offline that still need to reach the server — for the bar in the scaffold. */
    public val pending: StateFlow<Int> = outboxNotifier.pending

    /** The list behind the bar: what waits, and dropping one change with „Änderung verworfen“. */
    public val waiting: Flow<List<WaitingChange>> = outboxNotifier.waiting

    public suspend fun discard(id: Long) {
        if (outboxNotifier.discard(id)) messages.show(Message.Resource(R.string.outbox_discarded))
    }

    public fun acknowledge() { messages.acknowledge() }
}

/**
 * The screens the app demands before anything else: replacing a starting password and setting
 * up the second factor that admin rights require. MainActivity shows them instead of the app.
 */
public class MandatorySteps @Inject constructor(
    passwordRequired: PasswordRequired,
    secondFactorRequired: SecondFactorRequired,
    private val sessionService: SessionRepository,
) {
    public val startPasswordNeeded: StateFlow<Boolean> = passwordRequired.needed

    public val secondFactorNeeded: StateFlow<Boolean> = secondFactorRequired.needed

    public fun secondFactorConfigured(): Unit = sessionService.secondFactorConfigured()
}
