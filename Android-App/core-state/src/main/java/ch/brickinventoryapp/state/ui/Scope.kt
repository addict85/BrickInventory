package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataapi.parts.StorageLocationsRepository
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.accountOptions
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.session.FilterSource
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import javax.inject.Inject
import javax.inject.Singleton

/** Where the chosen filters per view live — on the device a DataStore file, in the test a map. */
public interface FilterStore {
    public suspend fun account(view: ScopeFilter.View): String
    public suspend fun storage(view: ScopeFilter.View): String
    public suspend fun setAccount(view: ScopeFilter.View, value: String)
    public suspend fun applyStorage(view: ScopeFilter.View, value: String)
    public suspend fun forgetAll()
}

public class ScopeFilterStore @Inject constructor(
    private val memory: ScopeFilterStorage,
) : FilterStore {
    override suspend fun account(view: ScopeFilter.View): String = memory.flow(view).first()
    override suspend fun storage(view: ScopeFilter.View): String = memory.storageFlow(view).first()
    override suspend fun setAccount(view: ScopeFilter.View, value: String): Unit = memory.set(view, value)
    override suspend fun applyStorage(view: ScopeFilter.View, value: String): Unit = memory.setStorage(view, value)
    override suspend fun forgetAll(): Unit = memory.resetAll()
}

/**
 * What the user is viewing: account and storage filters, the household's accounts and locations. A singleton
 * because several tabs show the same accounts; whoever changes a filter reloads its own list.
 */
public interface Scope : FilterSource {
    public val accounts: StateFlow<ScopeUiState>
    public val storage: StateFlow<StorageUiState>
    public fun accountFor(view: ScopeFilter.View): AccountSelection?
    public fun storageFor(view: ScopeFilter.View): String?
    public suspend fun setAccount(view: ScopeFilter.View, value: String)
    public suspend fun applyStorage(view: ScopeFilter.View, value: String)
    public suspend fun loadStock(owner: List<Int>)
    public suspend fun loginBegins()
    public fun reset()
}

@Singleton
public class ScopeService @Inject constructor(
    private val store: FilterStore,
    private val household: HouseholdRepository,
    private val parts: StorageLocationsRepository,
) : Scope {
    private val _accounts = MutableStateFlow(ScopeUiState())
    override val accounts: StateFlow<ScopeUiState> = _accounts.asStateFlow()

    private val _storage = MutableStateFlow(StorageUiState())
    override val storage: StateFlow<StorageUiState> = _storage.asStateFlow()

    /** Whose inventory the view shows, or null for „all accounts“. */
    override fun accountFor(view: ScopeFilter.View): AccountSelection? =
        AccountSelection.from(ScopeFilter.asQuery(_accounts.value.scopeModes[view]))

    /** The value for `storage=`, or null for „all locations“. */
    override fun storageFor(view: ScopeFilter.View): String? = ScopeFilter.storageAsQuery(_storage.value.modes[view])

    // Choices start on the multi-threaded application scope: one at a time, or a quick second one could store
    // before the first and leave the screen on one filter while the next start shows the other.
    private val choosing = Mutex()

    override suspend fun setAccount(view: ScopeFilter.View, value: String): Unit = choosing.withLock {
        store.setAccount(view, value)
        _accounts.update { it.copy(scopeModes = it.scopeModes + (view to value)) }
    }

    override suspend fun applyStorage(view: ScopeFilter.View, value: String): Unit = choosing.withLock {
        store.applyStorage(view, value)
        _storage.update { it.copy(modes = it.modes + (view to value)) }
    }

    /** The remembered filters from the store — once after signing in. */
    override suspend fun loadFilter() {
        val accounts = ScopeFilter.View.entries.associateWith { store.account(it) }
        val storage = ScopeFilter.View.entries.associateWith { store.storage(it) }
        _accounts.update { it.copy(scopeModes = accounts) }
        _storage.update { it.copy(modes = storage) }
    }

    /**
     * The household's accounts. A remembered filter on an account that no longer belongs falls back to „all“ —
     * otherwise the list would stay empty without a visible filter explaining it. That includes the last other
     * account leaving: a household of one has no account filter that could be removed.
     */
    override suspend fun loadMembers() {
        // Offline the stored members stand in, so that the filter keeps its choices.
        val r = household.refreshMembers()
        val stored = household.observeMembers().first()
        if (r is Outcome.Failure && !(r.transient && stored.state != null)) return _accounts.update { it.copy(membersFetch = loadError(r)) }
        val members = stored.list
        val allowed = accountOptions(members, "", "").map { it.first }
        _accounts.update { st ->
            st.copy(
                householdMembers = members,
                membersFetch = Load.Data(Unit, stored.state.takeIf { r is Outcome.Failure }),
                scopeModes = st.scopeModes.mapValues { (_, v) -> if (v in allowed) v else ScopeFilter.ALL },
            )
        }
    }

    /** The occupied locations in the gallery's scope — they feed the storage filter. */
    override suspend fun fetchStorageLocations() {
        when (val r = parts.getLocations(accountFor(ScopeFilter.View.GALLERY))) {
            is Outcome.Success -> _storage.update { it.copy(locations = r.data, locationsFetch = Load.Data(Unit)) }
            is Outcome.Failure -> _storage.update { it.copy(locationsFetch = loadError(r)) }
        }
    }

    /** The stock of a set's owners — suggestions for the storage-location field. */
    override suspend fun loadStock(owner: List<Int>) {
        when (val r = parts.getLocationStock(owner)) {
            is Outcome.Success -> _storage.update { it.copy(stock = r.data, locationsFetch = Load.Data(Unit)) }
            is Outcome.Failure -> _storage.update { it.copy(locationsFetch = loadError(r)) }
        }
    }

    /** One's own locations including the default — for capture and management; what the store then has is shown. */
    override suspend fun loadOwnLocations() {
        parts.refreshLocationStock()
        val stock = parts.observeLocationStock().first().list
        _storage.update {
            it.copy(own = stock.map { v -> v.location }, default = stock.firstOrNull { v -> v.default }?.location)
        }
    }

    /**
     * Every sign-in starts with „all accounts“: a filter that survives signing out
     * would make the collection look halved next time, with nothing pointing
     * to why. The same rule as in the web app.
     */
    override suspend fun loginBegins() {
        store.forgetAll()
        reset()
    }

    override fun reset() {
        _accounts.value = ScopeUiState()
        _storage.value = StorageUiState()
    }
}
