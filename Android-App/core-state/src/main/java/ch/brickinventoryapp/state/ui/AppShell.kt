package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.stock.OutboxState.HeldChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.WaitingChange
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.SessionRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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

    private val _sending = MutableStateFlow(false)

    /** While „Jetzt senden“ runs, its button takes no second tap. */
    public val sending: StateFlow<Boolean> = _sending.asStateFlow()

    /** Each decision confirms itself in the snackbar only if the entry was still there. */
    public suspend fun decide(d: OutboxDecision) {
        val done = when (d) {
            is OutboxDecision.Discard -> outboxNotifier.discard(d.id)
            is OutboxDecision.Resend -> outboxNotifier.resend(d.id)
            is OutboxDecision.DropHeld -> outboxNotifier.dropHeld(d.id)
            OutboxDecision.SendNow -> return sendNow()
        }
        if (done) messages.show(Message.Resource(if (d is OutboxDecision.Resend) R.string.outbox_resent else R.string.outbox_discarded))
    }

    /** The bar itself says when all are out; only what stayed needs a word. */
    private suspend fun sendNow() {
        if (!_sending.compareAndSet(expect = false, update = true)) return
        try {
            if (!outboxNotifier.sendNow()) messages.show(Message.Resource(R.string.outbox_send_failed))
        } finally {
            _sending.value = false
        }
    }

    public fun acknowledge() { messages.acknowledge() }
}

/** One decision at the outbox bar or in the list behind it, there by the id of a waiting or held change. */
public sealed interface OutboxDecision {
    /** What waits goes out now, not with the next scheduled run. Sign-out asks for it before anything is given up. */
    public data object SendNow : OutboxDecision

    /** A waiting change is not sent. */
    public data class Discard(val id: Long) : OutboxDecision

    /** A held change is queued again („trotzdem übernehmen“, „erneut versuchen“). */
    public data class Resend(val id: Long) : OutboxDecision

    /** A held change is given up; the server's state stays. */
    public data class DropHeld(val id: Long) : OutboxDecision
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
