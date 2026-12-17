package ch.brickinventoryapp.state.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.Scope
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Notifications into the app's one channel, along with the strings they're built from. */
public interface Messages : Texts {
    /** Null shows nothing. */
    public fun show(text: String?)

    /** Retract an outdated notification, e.g. after a successful second scan. */
    public fun acknowledge()
}

public class AppMessages @Inject constructor(
    private val channel: MessageChannel,
    texts: Texts,
) : Messages, Texts by texts {
    override fun show(text: String?): Unit = channel.show(text)
    override fun acknowledge(): Unit = channel.acknowledge()
}

/**
 * Account and storage-location filter, as a scope displays and sets them. The screens
 * read `viewport` and `storageState` on the ViewModel; this passes the filter choice
 * through by delegation, instead of inheriting it from a base class.
 */
public interface FilterChoice : FilterRefresh {
    public val viewport: StateFlow<ScopeUiState>
    public val storageState: StateFlow<StorageUiState>

    /** The value for `accounts=`, or null for „all accounts“. */
    public fun accountFor(view: ScopeFilter.View): AccountSelection?

    /** The value for `storage=`, or null for „all locations“. */
    public fun storageFor(view: ScopeFilter.View): String?

    /** [accountFor] as an input: a screen's flows follow a filter change without being told. */
    public fun accountFlow(view: ScopeFilter.View): Flow<AccountSelection?> =
        viewport.map { accountFor(view) }.distinctUntilChanged()

    /** [storageFor] as an input, empty counted as none. */
    public fun storageFlow(view: ScopeFilter.View): Flow<String?> =
        storageState.map { storageFor(view)?.ifBlank { null } }.distinctUntilChanged()

    public fun setScope(view: ScopeFilter.View, value: String)
    public fun setStorageFilter(view: ScopeFilter.View, value: String)

    /** Suggestions for the storage-location field: the locations of the owners of the shown entry. */
    public fun loadLocationStock(owner: List<Int>)

    /** One's own locations including the default — for the capture dialogs. */
    public fun loadOwnLocations()
}

/**
 * What every area screen works in: the signed-in [session], the account and location
 * [filter] it shows, and the [messages] it reports to. One holder because every area
 * ViewModel needs the three together; each stays its own interface, so a test still fakes one.
 */
public class AreaContext @Inject constructor(
    public val session: Session,
    public val filter: FilterChoice,
    public val messages: Messages,
)

/** The filter steps a caller waits for, because it reloads its list after them. */
public interface FilterRefresh {
    /** For scopes that reload their list after setting it. */
    public suspend fun setAccount(view: ScopeFilter.View, value: String)
    public suspend fun applyStorage(view: ScopeFilter.View, value: String)

    /** After a change in the scope whose result the caller waits for. */
    public suspend fun loadMembers()
    public suspend fun fetchStorageLocations()
    public suspend fun ownLocationsNew()
}

/**
 * In the app's scope: a filter that someone set is remembered, even if
 * the screen disappears right after. The scope state is a
 * singleton and tolerates any thread.
 */
public class AreaFilter @Inject constructor(
    private val service: Scope,
    @param:ApplicationScope private val area: CoroutineScope,
) : FilterChoice {
    override val viewport: StateFlow<ScopeUiState> = service.accounts
    override val storageState: StateFlow<StorageUiState> = service.storage
    override fun accountFor(view: ScopeFilter.View): AccountSelection? = service.accountFor(view)
    override fun storageFor(view: ScopeFilter.View): String? = service.storageFor(view)
    override fun setScope(view: ScopeFilter.View, value: String) { area.launch { setAccount(view, value) } }
    override fun setStorageFilter(view: ScopeFilter.View, value: String) { area.launch { applyStorage(view, value) } }
    override fun loadLocationStock(owner: List<Int>) { area.launch { service.loadStock(owner) } }
    override fun loadOwnLocations() { area.launch { service.loadOwnLocations() } }
    override suspend fun setAccount(view: ScopeFilter.View, value: String): Unit = service.setAccount(view, value)
    override suspend fun applyStorage(view: ScopeFilter.View, value: String): Unit = service.applyStorage(view, value)
    override suspend fun loadMembers(): Unit = service.loadMembers()
    override suspend fun fetchStorageLocations(): Unit = service.fetchStorageLocations()
    override suspend fun ownLocationsNew(): Unit = service.loadOwnLocations()
}

/**
 * After a sign-out, the scope clears whatever belonged to the previous account; the
 * next user on the same device would otherwise see it. drop(1): the counter already
 * stands at its value when collecting starts, and that is not a new sign-out.
 */
public fun ViewModel.logoutSequence(session: Session, reset: () -> Unit) {
    viewModelScope.launch { session.logouts.drop(1).collect { reset() } }
}
