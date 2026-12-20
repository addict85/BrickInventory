package ch.brickinventoryapp.state.ui.viewmodel

import ch.brickinventoryapp.state.session.Session
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Delete-with-undo marks that outlive one screen: a list tab and the detail page above it each use their own
 * ViewModel, yet the tab shows „Rückgängig“ for what the detail marked. A mark belongs to the session it was set
 * in: the first slot asked for in a new session drops the old marks, and an old one is never deleted under the
 * next account's token.
 */
@Singleton
public class PendingDeletions @Inject constructor(private val session: Session) {
    private val slots = ConcurrentHashMap<String, MutableStateFlow<Any?>>()
    private val stamps = ConcurrentHashMap<String, Long>()
    private var generation = session.logouts.value

    /** The shared mark under [key]; one key per entry type, the type of [T] must stay the same for a key. */
    public fun <T : Any> mark(key: String, scope: CoroutineScope, delete: suspend (T) -> Unit): DeletionMark<T> {
        val stamp = object : SessionStamp {
            override fun stamp() { stamps[key] = session.logouts.value }
            override fun current() = stamps[key] == session.logouts.value
        }
        @Suppress("UNCHECKED_CAST") // one key, one entry type: the callers own their keys
        return DeletionMark(scope, slot(key) as MutableStateFlow<T?>, stamp, delete)
    }

    @Synchronized
    private fun slot(key: String): MutableStateFlow<Any?> {
        val now = session.logouts.value
        if (now != generation) {
            slots.values.forEach { it.value = null }
            stamps.clear()
            generation = now
        }
        return slots.getOrPut(key) { MutableStateFlow(null) }
    }
}
