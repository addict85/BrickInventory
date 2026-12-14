package ch.brickinventoryapp.share.ui.viewmodel

import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedFinances
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.share.ui.ShareTarget
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** One row of a shared list, already in the shape the screen draws. Prices only where the share has them. */
public data class ShareRow(
    val key: String,
    val title: String,
    val number: String,
    val details: List<String> = emptyList(),
    val quantity: Int? = null,
    val image: String? = null,
    val price: Money? = null,
    val purchase: Money? = null,
    /** Shown in the guest's language; a value this app does not know is left out rather than shown raw. */
    val condition: Condition? = null,
)

/** The content of the selected view. */
public sealed interface ShareContent {
    public data object Loading : ShareContent

    public data class Rows(
        val rows: List<ShareRow>,
        val total: Int,
        val page: Int,
        val currency: CurrencyCode = CurrencyCode.NONE,
        val loadingMore: Boolean = false,
    ) : ShareContent

    public data class Finances(val finances: SharedFinances) : ShareContent

    public data class Failure(val problem: ShareProblem) : ShareContent
}

/**
 * A share's page. [views]: the shared views the server still allows, in a fixed order. [problem] stands for the
 * whole share (ended, session gone, certificate); the content's own failure only for the selected view.
 */
public data class ShareUiState(
    val share: ReceivedShare? = null,
    val views: List<SharedView> = emptyList(),
    val tab: SharedView? = null,
    val search: String = "",
    val content: ShareContent = ShareContent.Loading,
    val problem: ShareProblem? = null,
    /** Pulled down: the rows stay while info and first page come anew. */
    val refreshing: Boolean = false,
)

/** What the share screen can do; the ViewModel implements it, previews and tests pass their own. */
public interface ShareActions {
    public fun select(view: SharedView)
    public fun search(text: String)
    public fun more()
    public fun retry()
    public fun refresh()
    public suspend fun image(address: String): ImageBitmap?
}

/**
 * The guest's look at one share: fresh info first (views and expiry may have changed), then the selected view.
 * Nothing is kept beyond this ViewModel: a share's data lives as long as its screen.
 */
@HiltViewModel
public class ShareViewModel @Inject constructor(
    private val repository: ShareRepository,
    private val content: SharedContent,
    @param:Dispatcher(BrickDispatchers.Default) private val compute: CoroutineDispatcher,
    saved: SavedStateHandle,
) : ViewModel(), ShareActions {
    public val id: String = saved.toRoute<ShareTarget.View>().id

    private val _state = MutableStateFlow(ShareUiState(share = repository.shares.value.firstOrNull { it.id == id }))
    private val loader = ShareLoader(repository, content, id, PageState(_state), viewModelScope)

    public val state: StateFlow<ShareUiState> = _state
        .onStart { if (_state.value.content == ShareContent.Loading) loader.open() }
        .stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    override fun select(view: SharedView): Unit = loader.select(view)

    override fun search(text: String): Unit = loader.search(text)

    override fun more(): Unit = loader.more()

    override fun retry(): Unit = loader.open()

    override fun refresh(): Unit = loader.open(refreshing = true)

    override suspend fun image(address: String): ImageBitmap? {
        val bytes = content.image(id, address) ?: return null
        return withContext(compute) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }
    }
}
