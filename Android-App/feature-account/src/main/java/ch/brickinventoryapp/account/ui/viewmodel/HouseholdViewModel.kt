package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.HouseholdUiState
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.session.Session
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The household: link accounts, invitations, unlinking.
 *
 * Who belongs and what's allowed is decided by the server
 * (`utils/household.ts`). Errors live in [HouseholdUiState.fetch], not in the
 * message channel: the card shows them as long as it's open.
 */
@HiltViewModel
class HouseholdViewModel @Inject constructor(
    private val session: Session,
    private val filter: FilterChoice,
    private val sync: StockReconciliation,
    private val household: HouseholdRepository,
) : ViewModel(), FilterChoice by filter {

    val state: StateFlow<AppUiState> = session.state

    /** The time from which an invitation is valid; fixed in tests, otherwise the expiry date drifts in the image. */
    var now: () -> Long = System::currentTimeMillis

    init {
        logoutSequence(session) { reset() }
    }

    private val _householdState = MutableStateFlow(HouseholdUiState())

    /** Whoever opens the card gets the household fresh; a short absence keeps it. */
    val householdState: StateFlow<HouseholdUiState> = _householdState.refreshingOn(flowOf(Unit)) { loadHousehold() }
        .stateIn(viewModelScope, WHILE_SHOWN, _householdState.value)

    /**
     * Without a connection the stored status stands in, with its time („Stand von …“); the
     * actions stay online-only and report the usual error.
     */
    fun loadHousehold() {
        viewModelScope.launch {
            _householdState.update { it.copy(fetch = Load.Loads) }
            val r = household.refreshHousehold()
            val stored = household.observeHousehold().first()
            _householdState.update {
                when {
                    r is Outcome.Success -> it.copy(fetch = Load.Data(Unit), status = stored.single, inviteCode = null, offlineStatus = null)
                    r is Outcome.Failure && r.transient && stored.state != null ->
                        it.copy(fetch = Load.Data(Unit), status = stored.single, offlineStatus = stored.state)
                    r is Outcome.Failure -> it.copy(fetch = loadError(r))
                    else -> it
                }
            }
        }
    }

    fun createHouseholdInvite() {
        viewModelScope.launch {
            _householdState.update { it.copy(fetch = Load.Loads) }
            when (val r = household.createHouseholdInvite()) {
                is Outcome.Success -> _householdState.update { it.copy(fetch = Load.Data(Unit), inviteCode = r.data.code,
                    inviteValidUntil = r.data.validSeconds?.let { s -> now() + s * 1000L }) }
                is Outcome.Failure -> _householdState.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    /**
     * Only the invitation code: the login is enough (owner's decision), no password and no
     * second factor. On success, the status reloads.
     */
    fun redeemHouseholdInvite(code: String) {
        viewModelScope.launch {
            _householdState.update { it.copy(fetch = Load.Loads) }
            when (val r = household.redeemHouseholdInvite(code.trim())) {
                is Outcome.Success -> {
                    _householdState.update { it.copy(fetch = Load.Data(Unit), redeemed = it.redeemed + 1) }
                    accountsChanged(inventoryChanged = false)
                }
                is Outcome.Failure -> _householdState.update { it.copy(fetch = redeemError(r)) }
            }
        }
    }

    /**
     * For the lockout after failed attempts, the server has promised no
     * dedicated code, only status 429; its message names the wait time and takes precedence.
     */
    private fun redeemError(r: Outcome.Failure): Load.Failure = when {
        r.code == ErrorCode.TOO_MANY_FAILED_ATTEMPTS || (r as? Outcome.Failure.Server)?.status == 429 ->
            loadError(r).copy(message = if (r.message.isBlank()) Message.Resource(R.string.household_redeem_locked) else Message.Text(r.message))
        else -> loadError(r)
    }

    /** [subUserId]: unlink a sub-account; [mainUserId]: unlink from this parent account. */
    fun unlinkHousehold(subUserId: Int? = null, mainUserId: Int? = null) {
        viewModelScope.launch {
            when (val r = household.unlinkHousehold(subUserId, mainUserId)) {
                is Outcome.Success -> accountsChanged(inventoryChanged = true)
                // Without a message, you tap "unlink" and visibly nothing happens.
                is Outcome.Failure -> _householdState.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    /** Hide the hint about an account that's no longer visible. */
    fun discardSeparateAccount(subUserId: Int) {
        viewModelScope.launch {
            when (val r = household.discardSeparateAccount(subUserId)) {
                is Outcome.Success -> loadHousehold()
                is Outcome.Failure -> _householdState.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    /** New accounts in the household: status, account filter and — when unlinking — the visible inventory. */
    private suspend fun accountsChanged(inventoryChanged: Boolean) {
        loadHousehold()
        filter.loadMembers()
        if (inventoryChanged) sync.stock()
    }

    private fun reset() {
        _householdState.value = HouseholdUiState()
    }
}
