package ch.brickinventoryapp.share.ui.viewmodel

import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedSetsPage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** A list as far as it is loaded: [value] holds every page so far, [failure] why the last fetch failed. */
public data class Paged<P>(
    val value: P? = null,
    val page: Int = 0,
    val loading: Boolean = true,
    val loadingMore: Boolean = false,
    val failure: ShareProblem? = null,
    /** More rows than loaded: the end of the list asks for the next page. */
    val more: Boolean = false,
)

/** How one kind of page is joined to the ones above it and how far it reaches. */
internal class PageShape<P>(val join: (shown: P, next: P) -> P, val shown: (P) -> Int, val total: (P) -> Int)

internal fun <T> pageShape(): PageShape<SharePage<T>> =
    PageShape({ a, b -> b.copy(rows = a.rows + b.rows) }, { it.rows.size }, { it.total })

internal val SETS_SHAPE: PageShape<SharedSetsPage> = PageShape(
    // The themes come with the first page only; a later page must not empty the filter.
    { a, b -> b.copy(sets = a.sets + b.sets, prices = a.prices + b.prices, themes = a.themes) },
    { it.sets.size },
    { it.total },
)

/** What the share as a whole must hear of a fetch: it ended, the view was taken back. */
internal class PagerEvents(val whole: (ShareProblem) -> Unit, val hidden: () -> Unit)

/**
 * One of the owner's lists, page by page as the owner's screens load them. One job at a time: a new search or
 * filter cancels the running fetch, so a slow answer for the old query cannot overwrite the new one.
 */
internal class GuestPager<P>(
    private val scope: CoroutineScope,
    private val shape: PageShape<P>,
    private val events: PagerEvents,
    private val fetch: suspend (page: Int) -> ShareResult<P>,
) {
    private val _state = MutableStateFlow(Paged<P>())
    val state: StateFlow<Paged<P>> = _state.asStateFlow()
    private var job: Job? = null

    /** From the first page; [pause] lets a typed search wait for the next key. */
    fun reload(pause: Long = 0L) {
        job?.cancel()
        job = scope.launch {
            if (pause > 0) delay(pause)
            _state.update { it.copy(loading = true, failure = null) }
            load(1)
        }
    }

    fun more() {
        val now = _state.value
        if (!now.more || now.loadingMore || now.loading || job?.isActive == true) return
        _state.update { it.copy(loadingMore = true) }
        job = scope.launch { load(now.page + 1) }
    }

    private suspend fun load(page: Int) {
        when (val r = fetch(page)) {
            is ShareResult.Ok -> _state.update { now ->
                val joined = now.value?.takeIf { page > 1 }?.let { shape.join(it, r.value) } ?: r.value
                Paged(joined, page, loading = false, more = shape.shown(joined) < shape.total(joined))
            }
            ShareResult.ViewNotAllowed -> {
                _state.update { it.copy(loading = false, loadingMore = false) }
                events.hidden()
            }
            is ShareResult.Ended, ShareResult.SessionInvalid, is ShareResult.CertificateRejected -> {
                _state.update { it.copy(loading = false, loadingMore = false) }
                r.problem()?.let(events.whole)
            }
            else -> _state.update { it.copy(loading = false, loadingMore = false, failure = r.problem() ?: ShareProblem.Other("")) }
        }
    }
}

/** A single answer (counters, an overview): loading, the value, or why it is missing. */
public data class Loaded<T>(val value: T? = null, val loading: Boolean = true, val failure: ShareProblem? = null)

/** Loads one answer into a [Loaded]; again on demand. The same cases as [GuestPager]. */
internal class GuestSingle<T>(
    private val scope: CoroutineScope,
    private val events: PagerEvents,
    private val fetch: suspend () -> ShareResult<T>,
) {
    private val _state = MutableStateFlow(Loaded<T>())
    val state: StateFlow<Loaded<T>> = _state.asStateFlow()
    private var job: Job? = null

    /** [pause] lets a typed search wait for the next key, as [GuestPager.reload]. */
    fun reload(pause: Long = 0L) {
        job?.cancel()
        job = scope.launch {
            if (pause > 0) delay(pause)
            _state.update { it.copy(loading = true, failure = null) }
            when (val r = fetch()) {
                is ShareResult.Ok -> _state.value = Loaded(r.value, loading = false)
                // Said here too: a detail page has no share page around it to take the refusal over.
                ShareResult.ViewNotAllowed -> {
                    _state.update { it.copy(loading = false, failure = ShareProblem.Other("")) }
                    events.hidden()
                }
                is ShareResult.Ended, ShareResult.SessionInvalid, is ShareResult.CertificateRejected -> {
                    _state.update { it.copy(loading = false, failure = r.problem()) }
                    r.problem()?.let(events.whole)
                }
                else -> _state.update { it.copy(loading = false, failure = r.problem() ?: ShareProblem.Other("")) }
            }
        }
    }
}
