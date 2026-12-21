package ch.brickinventoryapp.state.ui.viewmodel

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Delete with „undo“, as for sets and the wishlist: the entry disappears from the
 * display immediately, the server only learns of it with [execute]. This way „undo“ needs no
 * path back on the server and also works offline.
 */
public class DeletionMark<T : Any> internal constructor(
    private val scope: CoroutineScope,
    private val slot: MutableStateFlow<T?>,
    private val session: SessionStamp?,
    private val delete: suspend (T) -> Unit,
) {
    public constructor(scope: CoroutineScope, delete: suspend (T) -> Unit) : this(scope, MutableStateFlow(null), null, delete)

    public val value: StateFlow<T?> = slot.asStateFlow()

    /** A still-open earlier deletion is carried out first: it no longer has a snackbar. */
    public fun reserve(entry: T) {
        execute()
        session?.stamp()
        slot.value = entry
    }

    /** [only]: only this entry; the snackbar of a superseded deletion doesn't bring the next one back. */
    public fun undo(only: T? = null) {
        val v = slot.value ?: return
        if (only != null && v != only) return
        slot.compareAndSet(v, null)
    }

    /** [only]: only this entry; otherwise the next one would be deleted without „undo“. */
    public fun execute(only: T? = null) {
        val v = slot.value ?: return
        if (only != null && v != only) return
        // Two screens share a slot: only the one that empties it deletes, and never for an ended session.
        if (!slot.compareAndSet(v, null) || session?.current() == false) return
        // Immediately and not cancellable: if the snackbar ends because the page is left,
        // the ViewModel goes with it right away, and the deletion must not be lost in the process.
        scope.launch(start = CoroutineStart.UNDISPATCHED) { withContext(NonCancellable) { delete(v) } }
    }
}

/** Which session a shared slot's entry was marked in. */
internal interface SessionStamp {
    fun stamp()
    fun current(): Boolean
}
