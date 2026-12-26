package ch.brickinventoryapp.state.testing

import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map

/** The outbox as seen from outside, without a store: the test sets count, events and refused items. */
class OutboxStateFake : OutboxState {
    val number = MutableStateFlow(0)
    val signIns = MutableStateFlow(1)
    val reported = MutableSharedFlow<ReconcileEvent>(extraBufferCapacity = 4)
    val refused = MutableStateFlow<List<OutboxState.DiscardedChange>>(emptyList())
    var scheduled = 0
    var givenUp = 0

    override fun pending() = number
    override val events = reported
    override fun discarded() = refused
    override suspend fun acknowledge(v: OutboxState.DiscardedChange) { refused.value -= v }
    override fun signedIn(): Flow<Unit> = signIns.map { }
    override suspend fun scheduleLeftover() { scheduled++ }
    override suspend fun sendNow() = number.value == 0
    override suspend fun unsent() = number.value
    override suspend fun giveUpUnsent() {
        givenUp++
        number.value = 0
    }
    override fun held() = flowOf(emptyList<OutboxState.HeldChange>())
    override suspend fun resend(id: Long) = false
    override suspend fun dropHeld(id: Long) = false
    override fun waiting() = flowOf(emptyList<OutboxState.WaitingChange>())
    override suspend fun discard(id: Long) = false
}
