package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.stock.Baseline.HeldChange
import ch.brickinventoryapp.dataapi.stock.Baseline.WaitingChange
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.SessionRepository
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

    /** Edits the server did not take over; the same bar opens them. */
    public val held: Flow<List<HeldChange>> = outboxNotifier.held

    /** Each decision confirms itself in the snackbar only if the entry was still there. */
    public suspend fun decide(d: OutboxDecision) {
        val done = when (d) {
            is OutboxDecision.Discard -> outboxNotifier.discard(d.id)
            is OutboxDecision.Resend -> outboxNotifier.resend(d.id)
            is OutboxDecision.DropHeld -> outboxNotifier.dropHeld(d.id)
        }
        if (done) messages.show(Message.Resource(if (d is OutboxDecision.Resend) R.string.outbox_resent else R.string.outbox_discarded))
    }

    public fun acknowledge() { messages.acknowledge() }
}

/** One decision in the list behind the outbox bar, by the id of a waiting or held change. */
public sealed interface OutboxDecision {
    public val id: Long

    /** A waiting change is not sent. */
    public data class Discard(override val id: Long) : OutboxDecision

    /** A held change is queued again („trotzdem übernehmen“, „erneut versuchen“). */
    public data class Resend(override val id: Long) : OutboxDecision

    /** A held change is given up; the server's state stays. */
    public data class DropHeld(override val id: Long) : OutboxDecision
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
