package ch.brickinventoryapp.state.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.state.ui.MandatorySteps
import ch.brickinventoryapp.state.ui.OutboxDecision
import ch.brickinventoryapp.state.ui.ScaffoldNotices
import ch.brickinventoryapp.state.ui.Scope
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.uistate.ScrollMemory
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * What MainActivity displays: session, snackbar, the mandatory screens and the target of a
 * tapped notification. The session's work is done by [SessionRepository]; it
 * lives in the app's scope and starts with it (BrickInventoryApp), not with this ViewModel.
 */
@HiltViewModel
public class AppViewModel @Inject constructor(
    private val sessionService: SessionRepository,
    session: Session,
    scopeService: Scope,
    public val scrollMemory: ScrollMemory,
    private val notices: ScaffoldNotices,
    private val mandatory: MandatorySteps,
) : ViewModel() {

    public val state: StateFlow<AppUiState> = session.state

    /** Splash and start screen wait for it (Session.loginKnown). */
    public val loginKnown: StateFlow<Boolean> = session.loginKnown

    /** Rises with every sign-out; the activity replaces every screen's ViewModels with it (SessionScope in the app). */
    public val sessionGeneration: StateFlow<Long> = session.logouts

    /**
     * One element per fresh sign-in, for the device-key binding (MainActivity). A recreated
     * activity collects anew and gets nothing: the server would refuse a key that late.
     */
    public val keyBindings: Flow<Unit> = session.keyBinding.let { k -> k.isDue.filter { it && k.take() }.map { } }

    public val snackbar: StateFlow<Message?> = notices.snackbar

    public val pendingChanges: StateFlow<Int> = notices.pending

    /** Behind the outbox bar: the waiting changes, and discarding one after its confirmation. */
    public val waitingChanges: StateFlow<List<OutboxState.WaitingChange>> =
        notices.waiting.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** Edits the server did not take over (conflict, refusal), behind the same bar. */
    public val heldChanges: StateFlow<List<OutboxState.HeldChange>> =
        notices.held.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** What the user decided in the list behind the outbox bar. */
    public fun decide(d: OutboxDecision) {
        viewModelScope.launch { notices.decide(d) }
    }

    public val sending: StateFlow<Boolean> = notices.sending

    public fun clearSnackbar(): Unit = notices.acknowledge()

    /** With a starting password, MainActivity shows the replacement screen instead of the app. */
    public val startPasswordNeeded: StateFlow<Boolean> = mandatory.startPasswordNeeded

    /** Admin rights without a second factor: MainActivity shows its setup. */
    public val secondFactorNeeded: StateFlow<Boolean> = mandatory.secondFactorNeeded

    public val viewport: StateFlow<ScopeUiState> = scopeService.accounts
    public val storageState: StateFlow<StorageUiState> = scopeService.storage

    private val _linkTarget = MutableStateFlow<AppLink?>(null)

    /** Where a notification, app link or shortcut leads; the NavHost redeems it (AppNavigation). */
    public val linkTarget: StateFlow<AppLink?> = _linkTarget.asStateFlow()

    public fun secondFactorConfigured(): Unit = mandatory.secondFactorConfigured()

    public fun logout(guestShares: GuestShares = GuestShares.KEEP, unsent: UnsentEdits = UnsentEdits.KEEP): Job =
        sessionService.logout(guestShares, unsent)

    public fun loadHouseholdMembers(): Unit = sessionService.loadMembers()

    public fun loadStorageLocations(): Unit = sessionService.fetchStorageLocations()

    public fun loadSettings(): Unit = sessionService.loadSettings()

    /**
     * Back in the foreground: a default state changed in the web app then also takes
     * effect in a running session, and filter lists whose only fetch failed at
     * startup catch up. Signed out, nobody asks.
     */
    public fun inForeground() {
        if (!state.value.isLoggedIn) return
        loadSettings()
        loadHouseholdMembers()
        loadStorageLocations()
    }

    // ── Start from outside ────────────────────────────────────────────────────

    /** The intent arrives at the edge of the app, and that edge is the activity. */
    public fun requestLink(link: AppLink?) {
        // Checked again here: the set number becomes part of a navigation route.
        if (link is AppLink.SetDetail && AppLink.setDetail(link.setNumber) == null) return
        _linkTarget.value = link ?: return
    }

    /** Done — otherwise the app would jump again on the next recomposition. */
    public fun linkHandled() {
        _linkTarget.value = null
    }
}
