package ch.brickinventoryapp.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.lifecycle.HasDefaultViewModelProviderFactory
import androidx.lifecycle.VIEW_MODEL_STORE_OWNER_KEY
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.MutableCreationExtras
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel

/**
 * Every ViewModel below [content] lives in a store of this session: a new [generation] (a sign-out) clears the old
 * store, and with it the NavController's and so every destination's ViewModels. Clearing user data on sign-out no
 * longer depends on each ViewModel watching Session.logouts; one that forgets it still starts empty for the next user.
 */
@Composable
internal fun SessionScope(generation: Long, content: @Composable () -> Unit) {
    val parent = checkNotNull(LocalViewModelStoreOwner.current) { "SessionScope needs a ViewModelStoreOwner (the activity)" }
    val stores: SessionStores = viewModel(parent)
    val store = stores.storeFor(generation)
    val owner = remember(store) { SessionOwner(store, parent) }
    CompositionLocalProvider(LocalViewModelStoreOwner provides owner) {
        // A new NavController per session: it keeps its store from the first graph on and cannot move to another.
        key(generation) { content() }
    }
}

/** Holds the current session's store across configuration changes; the activity's end clears it too. */
internal class SessionStores : ViewModel() {
    private var generation: Long? = null
    private var store = ViewModelStore()

    /** Idempotent per [g]: composition may run twice for the same frame. */
    fun storeFor(g: Long): ViewModelStore {
        if (generation != null && generation != g) {
            store.clear()
            store = ViewModelStore()
        }
        generation = g
        return store
    }

    override fun onCleared() = store.clear()
}

/**
 * The session's store with the activity's factory, so hiltViewModel() works below it. The owner key points at this
 * owner: SavedStateHandles of ViewModels created here then also go with the session instead of outliving it.
 */
private class SessionOwner(override val viewModelStore: ViewModelStore, private val parent: ViewModelStoreOwner) :
    ViewModelStoreOwner, HasDefaultViewModelProviderFactory {
    private val factories get() = parent as? HasDefaultViewModelProviderFactory

    override val defaultViewModelProviderFactory: ViewModelProvider.Factory
        get() = factories?.defaultViewModelProviderFactory ?: ViewModelProvider.NewInstanceFactory()

    override val defaultViewModelCreationExtras: CreationExtras
        get() = MutableCreationExtras(factories?.defaultViewModelCreationExtras ?: CreationExtras.Empty).apply {
            set(VIEW_MODEL_STORE_OWNER_KEY, this@SessionOwner)
        }
}
