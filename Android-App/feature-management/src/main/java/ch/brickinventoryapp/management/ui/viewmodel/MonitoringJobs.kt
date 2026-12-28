package ch.brickinventoryapp.management.ui.viewmodel

import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadAs
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.dataOrNull
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal fun revoked(r: Outcome<*>) = r is Outcome.Failure && r.code == ErrorCode.ONLY_ADMINS

/** The background work (job table) and what the admin does with it: cancel, retry, start, clear. */
internal class BackgroundJobs(private val page: MonitoringPage) {
    private val admin = page.admin
    private val _background = MutableStateFlow(BackgroundUiState())
    val background = _background.asStateFlow()

    suspend fun load() {
        _background.update { it.copy(fetch = Load.Loading) }
        when (val r = admin.getBackgroundJobs()) {
            is Outcome.Success -> _background.update { BackgroundUiState(view = r.data) }
            is Outcome.Failure -> {
                _background.update { it.copy(fetch = loadError(r)) }
                if (revoked(r)) page.state.update { it.copy(accessRevoked = true) }
            }
        }
    }

    /*
     * The result is the message — on a 409 the server's sentence, because only it knows why the
     * job no longer fits in the meantime. The list is reloaded afterward, either way.
     */
    suspend fun requestJobCancel(id: String): Message =
        afterJob(admin.requestJobCancel(id)) { Message.Resource(R.string.background_cancelled_ok) }

    suspend fun repeatJob(id: String): Message =
        afterJob(admin.repeatJob(id)) { Message.Resource(R.string.background_retried_ok) }

    suspend fun startJobKind(kind: String, name: String): Message =
        afterJob(admin.startJobKind(kind)) {
            Message.Resource(if (it) R.string.background_started else R.string.background_nothing_started, listOf(name))
        }

    suspend fun emptyJobKind(kind: String): Message =
        afterJob(admin.emptyJobKind(kind)) { Message.Quantity(R.plurals.background_emptied, it) }

    private suspend fun <T> afterJob(r: Outcome<T>, success: (T) -> Message): Message {
        val sentence = when (r) {
            is Outcome.Success -> success(r.data)
            is Outcome.Failure -> errorMessage(r)
        }
        load()
        return sentence
    }
}

/** The Brickset queue: entries that wait or got stuck, retried or removed one by one. */
internal class BricksetQueue(private val page: MonitoringPage) {
    private val admin = page.admin
    private val state = page.state

    suspend fun load() {
        state.update { it.copy(queue = Load.Loading) }
        val r = admin.getBricksetQueue()
        state.update { it.copy(queue = r.loadAs()) }
    }

    fun retry(setNumber: String) = reportAfter(
        { repeatEntry(setNumber) },
        Message.Resource(R.string.monitoring_retry_queued, listOf(setNumber)),
        R.string.monitoring_retry_error,
        setNumber
    )

    /** The undo message already said „removed“; only a failure has something to add. */
    fun remove(setNumber: String) = reportAfter(
        { removeEntry(setNumber) },
        null,
        R.string.monitoring_delete_error,
        setNumber
    )

    /** Retries a stuck entry; reloads the list afterward. */
    suspend fun repeatEntry(setNumber: String): Outcome<Unit> {
        val r = admin.retryBricksetEntry(setNumber)
        if (r is Outcome.Success) load()
        return r
    }

    /**
     * Removes an entry, anticipated in the display. If the server fails, it reloads instead of
     * writing the old copy back — something else may have changed on the server in between.
     */
    suspend fun removeEntry(setNumber: String): Outcome<Unit> {
        state.update { s ->
            val without = s.queue.dataOrNull()?.filter { it.setNumber != setNumber }
            if (without == null) s else s.copy(queue = Load.Data(without))
        }
        val r = admin.deleteBricksetEntry(setNumber)
        if (r is Outcome.Failure) load()
        return r
    }

    /** [failure] takes the set number and the cause; „Fehler beim Löschen“ alone said neither. */
    private fun reportAfter(action: suspend () -> Outcome<Unit>, success: Message?, failure: Int, setNumber: String) {
        page.scope.launch {
            page.messages.show(
                when (val r = action()) {
                    is Outcome.Success -> success
                    is Outcome.Failure -> Message.Resource(failure, listOf(setNumber, errorMessage(r)))
                }
            )
        }
    }
}
