package ch.brickinventoryapp.share.ui.viewmodel

import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.state.ui.PageState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The fixed order of the tabs, as on the web guest page. */
private val ORDER = listOf(SharedView.SETS, SharedView.PARTS, SharedView.MINIFIGS, SharedView.WANTED, SharedView.FINANCES)

/** A typed search waits this long for the next key before it asks the server. */
private const val SEARCH_PAUSE_MS = 300L

/**
 * Loads a share's info and views into the page state. One job at a time: a new tab or search cancels the
 * running fetch, so a slow answer for the old tab cannot overwrite the new one.
 */
internal class ShareLoader(
    private val repository: ShareRepository,
    private val content: SharedContent,
    private val id: String,
    private val state: PageState<ShareUiState>,
    private val scope: CoroutineScope,
) {
    private var job: Job? = null

    fun open() = launchOnly {
        state.update { it.copy(problem = null, content = ShareContent.Loading) }
        load()
    }

    /** Like [open], but what is shown stays until the answer replaces it. */
    fun refresh() = launchOnly {
        state.update { it.copy(refreshing = true) }
        try {
            load()
        } finally {
            state.update { it.copy(refreshing = false) }
        }
    }

    private suspend fun load() {
        when (val r = repository.info(id)) {
            is ShareResult.Ok -> {
                val views = ORDER.filter { it in r.value.views }
                state.update {
                    it.copy(problem = null, share = r.value, views = views, tab = it.tab?.takeIf { t -> t in views } ?: views.firstOrNull())
                }
                fetch(page = 1)
            }
            else -> state.update { it.copy(problem = r.problem()) }
        }
    }

    fun select(view: SharedView) = launchOnly {
        state.update { it.copy(tab = view, search = "", content = ShareContent.Loading) }
        fetch(page = 1)
    }

    fun search(text: String) = launchOnly {
        state.update { it.copy(search = text) }
        delay(SEARCH_PAUSE_MS)
        state.update { it.copy(content = ShareContent.Loading) }
        fetch(page = 1)
    }

    fun more() {
        val rows = state.value.content as? ShareContent.Rows ?: return
        if (rows.loadingMore || rows.rows.size >= rows.total) return
        state.update { it.copy(content = rows.copy(loadingMore = true)) }
        launchOnly { fetch(page = rows.page + 1) }
    }

    private fun launchOnly(block: suspend () -> Unit) {
        job?.cancel()
        job = scope.launch { block() }
    }

    private suspend fun fetch(page: Int) {
        val view = state.value.tab ?: return
        val search = state.value.search
        val result: ShareResult<ShareContent> = when (view) {
            SharedView.SETS -> content.sets(id, search, page).rows(page) { it.asRows() }
            SharedView.PARTS -> content.parts(id, search, page).rows(page) { it.asRows() }
            SharedView.MINIFIGS -> content.minifigs(id, search, page).rows(page) { it.asRows() }
            SharedView.WANTED -> content.wanted(id, search, page).rows(page) { it.asRows() }
            SharedView.FINANCES -> when (val r = content.finances(id)) {
                is ShareResult.Ok -> ShareResult.Ok(ShareContent.Finances(r.value))
                else -> r.asFailure()
            }
        }
        when (result) {
            is ShareResult.Ok -> state.update { it.copy(content = appended(it.content, result.value)) }
            // The owner took this view back: its tab goes, the next one opens.
            ShareResult.ViewNotAllowed -> hide(view)
            is ShareResult.Ended, ShareResult.SessionInvalid, is ShareResult.CertificateRejected ->
                state.update { it.copy(problem = result.problem()) }
            else -> state.update { it.copy(content = ShareContent.Failure(result.problem() ?: ShareProblem.Other(""))) }
        }
    }

    private suspend fun hide(view: SharedView) {
        val views = state.value.views - view
        state.update { it.copy(views = views, tab = views.firstOrNull(), content = ShareContent.Loading) }
        if (views.isEmpty()) state.update { it.copy(content = ShareContent.Failure(ShareProblem.Other(""))) } else fetch(page = 1)
    }

    /** A further page goes below the rows already shown. */
    private fun appended(shown: ShareContent, fresh: ShareContent): ShareContent =
        if (shown is ShareContent.Rows && fresh is ShareContent.Rows && fresh.page > 1) {
            fresh.copy(rows = shown.rows + fresh.rows)
        } else {
            fresh
        }

    private inline fun <T> ShareResult<SharePage<T>>.rows(page: Int, map: (SharePage<T>) -> List<ShareRow>): ShareResult<ShareContent> =
        when (this) {
            is ShareResult.Ok -> ShareResult.Ok(ShareContent.Rows(map(value), value.total, page, value.currency))
            else -> asFailure()
        }
}

/** A failure under the content type; an answer never reaches here. */
private fun ShareResult<*>.asFailure(): ShareResult<ShareContent> = when (this) {
    is ShareResult.Ok -> error("an answer is no failure")
    is ShareResult.Ended -> this
    is ShareResult.CertificateRejected -> this
    is ShareResult.Failed -> this
    is ShareResult.SessionInvalid -> this
    is ShareResult.ViewNotAllowed -> this
    is ShareResult.CodeInvalid -> this
    is ShareResult.TooMany -> this
    is ShareResult.Network -> this
}
