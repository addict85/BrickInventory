package ch.brickinventoryapp.state.ui.viewmodel

import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * How long a screen's flows keep running after its last observer: a rotation or a quick look at
 * another app keeps state and fetches, a longer absence stops them and refreshes on return.
 */
public val WHILE_SHOWN: SharingStarted = SharingStarted.WhileSubscribed(5_000)

/** The server address as a refresh trigger: once per address, nothing without one. */
public fun Session.servers(): Flow<String> = state.map { it.serverUrl }.distinctUntilChanged().filter { it.isNotBlank() }

/**
 * [this] while observed, and [refresh] each time [on] emits meanwhile. A newer trigger cancels a
 * running refresh; so does the end of observing, which is what ties fetching to the screen.
 */
public fun <T> Flow<T>.refreshingOn(on: Flow<*>, refresh: suspend () -> Unit): Flow<T> = channelFlow {
    launch { on.collectLatest { refresh() } }
    collect { send(it) }
}

/** A typed filter text: the first value at once (process restore), later ones after [pauseMs] of quiet. */
@OptIn(FlowPreview::class)
public fun <T> Flow<T>.afterPause(pauseMs: Long): Flow<T> = merge(take(1), drop(1).debounce(pauseMs))

/**
 * A screen's „again“ (retry, pull-to-refresh) as a trigger. A count instead of an event: a
 * request made before the state is observed is not lost, and a new observer handles the newest one.
 */
public class Requests private constructor(private val count: MutableStateFlow<Int>) : Flow<Unit> by count.filter({ it > 0 }).map({ }) {
    public constructor() : this(MutableStateFlow(0))

    public fun request(): Unit = count.update { it + 1 }
}

/** What a stored list shows for one query, and how its last refresh ended. */
public data class Revalidated<T>(val local: Local<T>, val fetch: Load<Unit>) {
    /** The store's time when it stands in for a failed refresh; null when fresh. */
    public val offlineState: Long? get() = (fetch as? Load.Data)?.state
}

/**
 * Stale while revalidate for a list screen: the store's rows for the newest query at once, and a
 * refresh whenever [on] emits or, after that, [refreshOf] of the query changes. Without network the stored
 * rows count with their time; any other failure becomes [Load.Failure] and goes to [report].
 */
@OptIn(ExperimentalCoroutinesApi::class)
public fun <Q, T> Flow<Q>.revalidated(
    source: (Q) -> Flow<Local<T>>,
    refresh: suspend (Q) -> Outcome<Unit>,
    on: Flow<*>,
    report: (Outcome.Failure) -> Unit = {},
    refreshOf: (Q) -> Any? = { Unit },
): Flow<Revalidated<T>> = channelFlow {
    val queries: StateFlow<Q> = this@revalidated.stateIn(this)
    // null: a refresh is running.
    val outcome = MutableStateFlow<Outcome<Unit>?>(null)
    launch {
        // The first refresh waits for [on]; a new refresh key afterwards needs no trigger.
        merge(on.map { queries.value }, queries.distinctUntilChangedBy(refreshOf).drop(1)).collectLatest { q ->
            outcome.value = null
            val r = refresh(q)
            if (r is Outcome.Failure && (!r.transient || source(q).first().state == null)) report(r)
            outcome.value = r
        }
    }
    queries.flatMapLatest(source).combine(outcome) { l, r -> Revalidated(l, loadOf(r, l)) }
        .collect { send(it) }
}

/** A side fetch next to a list (key figures, filter values): its last good answer and how the newest went. */
public data class Fetched<T>(val value: T?, val load: Load<Unit>)

/**
 * [fetch] each time [on] emits, a newer trigger cancelling a running one. A failure keeps the
 * last good value: a side fetch is no reason to empty what the screen already shows.
 */
public fun <T> fetchedOn(on: Flow<*>, fetch: suspend () -> Outcome<T>): Flow<Fetched<T>> = channelFlow {
    var last: T? = null
    send(Fetched(null, Load.Data(Unit)))
    on.collectLatest {
        send(Fetched(last, Load.Loading))
        when (val r = fetch()) {
            is Outcome.Success -> {
                last = r.data
                send(Fetched(r.data, Load.Data(Unit)))
            }
            is Outcome.Failure -> send(Fetched(last, loadError(r)))
        }
    }
}

private fun loadOf(r: Outcome<Unit>?, l: Local<*>): Load<Unit> = when (r) {
    null -> Load.Loading
    is Outcome.Success -> Load.Data(Unit)
    is Outcome.Failure -> if (r.transient && l.state != null) Load.Data(Unit, l.state) else loadError(r)
}
