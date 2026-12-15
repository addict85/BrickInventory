package ch.brickinventoryapp.share.ui.viewmodel

import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.share.ui.ShareTarget
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** A shared set's detail: loading, the set with its instructions, or why it is not there. */
public sealed interface SharedSetState {
    public data object Loading : SharedSetState

    public data class Ready(val detail: SharedSetDetail) : SharedSetState

    public data class Failure(val problem: ShareProblem) : SharedSetState
}

/** One set of a share, fresh from the owner's server each time it opens; nothing of it is kept. */
@HiltViewModel
public class SharedSetViewModel @Inject constructor(
    private val content: SharedContent,
    @param:Dispatcher(BrickDispatchers.Default) private val compute: CoroutineDispatcher,
    saved: SavedStateHandle,
) : ViewModel() {
    private val target = saved.toRoute<ShareTarget.SetDetail>()
    public val setNumber: String = target.setNumber

    private val _state = MutableStateFlow<SharedSetState>(SharedSetState.Loading)
    public val state: StateFlow<SharedSetState> = _state
        .onStart { if (_state.value == SharedSetState.Loading) load() }
        .stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    public fun retry(): Unit = load()

    private fun load() {
        _state.value = SharedSetState.Loading
        viewModelScope.launch {
            _state.value = when (val r = content.set(target.id, target.setNumber)) {
                is ShareResult.Ok -> SharedSetState.Ready(r.value)
                // A set the share no longer shows reads like any other refusal: there is nothing to hide here.
                else -> SharedSetState.Failure(r.problem() ?: ShareProblem.Other(""))
            }
        }
    }

    /** What the viewer loads for [instruction]: this share's PDF, with the guest session. */
    public fun pdf(instruction: SharedInstruction): SharedPdf =
        SharedPdf(target.id, target.setNumber, instruction.id, instruction.manual)

    public suspend fun image(address: String): ImageBitmap? {
        val bytes = content.image(target.id, address) ?: return null
        return withContext(compute) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }
    }
}

/** The guest route of [this] PDF: the viewer's name for it, as on the web guest page. */
internal fun SharedPdf.address(): String =
    "/api/v2/share/sets/$setNumber/${if (manual) "uploads" else "instructions"}/$instruction"
