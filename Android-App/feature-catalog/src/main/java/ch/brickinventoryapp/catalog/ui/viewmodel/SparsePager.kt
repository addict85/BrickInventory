package ch.brickinventoryapp.catalog.ui.viewmodel

import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

/** One page of a server list and how many entries the whole list has. */
internal data class Page<T>(val items: List<T>, val total: Int)

/** What the list shows: page 1's fetch, the loaded pages by number, the ones on their way. */
internal data class Paged<T>(
    val fetch: Load<Unit> = Load.Loading,
    val pages: Map<Int, List<T>> = emptyMap(),
    val loading: Set<Int> = emptySet(),
    val total: Int = 0,
)

/**
 * Server pages with random access: the year bar jumps into the middle, so pages load where they become visible
 * (Paging 3 would need a PagingSource per jump). One generation per filter keeps a late old page out of the new list.
 */
@OptIn(ExperimentalCoroutinesApi::class)
internal class SparsePager<F, T>(
    private val restMs: Long,
    private val load: suspend (F, Int) -> Outcome<Page<T>>,
) {
    private val windows = MutableSharedFlow<IntRange>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val requests = MutableSharedFlow<Int>(extraBufferCapacity = 64)
    private val edits = MutableSharedFlow<(T) -> T>(extraBufferCapacity = 16)
    private var kept: Pair<F, Paged<T>>? = null

    /** What the grid shows; loaded once it has been still for [restMs], with a page of lead each way. Pages outside are cancelled. */
    fun visible(first: Int, last: Int) {
        windows.tryEmit(first..last)
    }

    /** Load [page] now, unless it is there or on its way. */
    fun ensure(page: Int) {
        if (page >= 1) requests.tryEmit(page)
    }

    /** Change entries already loaded (a mark), without fetching anything. */
    fun edit(change: (T) -> T) {
        edits.tryEmit(change)
    }

    /**
     * The pages for the newest filter. [again] starts the generation anew; [started] runs when a
     * generation fetches its first page (not when a kept one is shown again).
     */
    fun pages(filters: Flow<F>, again: Flow<Unit>, started: (F) -> Unit = {}): Flow<Paged<T>> =
        combine(filters, again.map { true }.onStart { emit(false) }) { f, forced -> f to forced }
            .flatMapLatest { (f, forced) -> generation(f, forced, started) }

    private fun generation(f: F, forced: Boolean, started: (F) -> Unit): Flow<Paged<T>> = channelFlow {
        val reuse = kept?.takeIf { !forced && it.first == f && it.second.pages.isNotEmpty() }?.second
        kept = null
        val st = MutableStateFlow(reuse?.copy(loading = emptySet()) ?: Paged())
        launch {
            st.collect {
                kept = f to it
                send(it)
            }
        }
        launch { edits.collect { change -> st.update { s -> s.copy(pages = s.pages.mapValues { (_, l) -> l.map(change) }) } } }
        // The server runs two catalog pages per account at a time: a page flung past must not hold up the visible one.
        val running = ConcurrentHashMap<Int, Job>()
        fun fetch(page: Int) {
            val s = st.value
            if (page in s.pages || page in s.loading) return
            st.update { it.copy(loading = it.loading + page) }
            running[page] = launch {
                val r = try {
                    load(f, page)
                } catch (e: CancellationException) {
                    st.update { it.copy(loading = it.loading - page) }
                    throw e
                } finally {
                    running.remove(page, coroutineContext[Job])
                }
                st.update { it.arrived(page, r) }
            }
        }
        launch { requests.collect(::fetch) }
        if (reuse == null) {
            started(f)
            st.update { it.copy(loading = it.loading + 1) }
            val r = load(f, 1)
            st.update {
                val rest = it.copy(loading = it.loading - 1)
                when (r) {
                    is Outcome.Success -> rest.copy(fetch = Load.Data(Unit), pages = it.pages + (1 to r.data.items), total = r.data.total)
                    is Outcome.Failure -> rest.copy(fetch = loadError(r))
                }
            }
        }
        windows.collectLatest { w ->
            delay(restMs)
            val wanted = (w.first - 1)..(w.last + 1)
            running.keys.filter { it !in wanted }.forEach { running[it]?.cancel() }
            for (page in wanted) if (page >= 1) fetch(page)
        }
    }

    /** Signing out: nothing of the previous account is shown again. */
    fun forget() {
        kept = null
    }
}

/** A page other than the first has answered; a failure only frees its slot. */
private fun <T> Paged<T>.arrived(page: Int, r: Outcome<Page<T>>): Paged<T> = when (r) {
    is Outcome.Success -> copy(
        loading = loading - page,
        pages = pages + (page to r.data.items),
        total = if (r.data.total > 0) r.data.total else total
    )
    is Outcome.Failure -> copy(loading = loading - page)
}
