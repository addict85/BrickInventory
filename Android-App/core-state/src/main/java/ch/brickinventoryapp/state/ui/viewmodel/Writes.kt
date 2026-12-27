package ch.brickinventoryapp.state.ui.viewmodel

import androidx.lifecycle.ViewModel
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.domain.AlarmInput
import ch.brickinventoryapp.state.session.Session
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import javax.inject.Inject

/**
 * Where the changes a person makes run: in the app's scope, not in the ViewModel's. Going back ends the ViewModel, but
 * what was entered must still arrive, and a refusal must still be said. On the main thread like viewModelScope.
 */
public class Writes @Inject constructor(
    @param:ApplicationScope private val app: CoroutineScope,
    @Dispatcher(BrickDispatchers.Main) main: CoroutineDispatcher,
    private val session: Session,
) {
    private val direct = (main as? MainCoroutineDispatcher)?.immediate ?: main

    internal val signedIn: Boolean get() = session.state.value.isLoggedIn

    public fun launch(write: suspend CoroutineScope.() -> Unit): Job = app.launch(direct, block = write)
}

/**
 * A field that saves while typing, once nothing was typed for [rest] ms. What still waits goes out at once when the
 * screen is left or another entry (another key) is edited, so no input is lost to the pause.
 */
public class PendingInput(private val writes: Writes, private val rest: Long = AlarmInput.QUIET_MS) {
    private class Waiting(val key: Any, val write: suspend () -> Unit) {
        lateinit var job: Job
    }

    private var waiting: Waiting? = null

    /** A write already on its way is not overtaken by the next one. */
    private val order = Mutex()

    public fun set(key: Any, write: suspend () -> Unit) {
        if (waiting?.key == key) waiting?.job?.cancel() else sendNow()
        val w = Waiting(key, write)
        waiting = w
        w.job = writes.launch {
            delay(rest)
            if (waiting === w) waiting = null
            order.withLock { write() }
        }
    }

    /** Signed out, nothing goes out any more: it would carry the next account's token. */
    public fun sendNow() {
        val w = waiting ?: return
        waiting = null
        w.job.cancel()
        if (writes.signedIn) writes.launch { order.withLock { w.write() } }
    }

    /** What waits under [key] is dropped, because something else decided the entry. */
    public fun drop(key: Any) {
        val w = waiting?.takeIf { it.key == key } ?: return
        waiting = null
        w.job.cancel()
    }
}

/** A [PendingInput] of this ViewModel; it sends what waits when the ViewModel goes. */
public fun ViewModel.pendingInput(writes: Writes): PendingInput =
    PendingInput(writes).also { input -> addCloseable(AutoCloseable { input.sendNow() }) }
