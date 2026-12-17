package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.HouseholdUiState
import ch.brickinventoryapp.account.ui.PendingInvite
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.session.Session
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.StepUpKind
import ch.brickinventoryapp.uistate.StepUpPrompt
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
 * The household: linking, invitations, unlinking; the rules are the server's (`src/household/rules.ts`). Errors live
 * in [HouseholdUiState.fetch], not in the message channel, so the card shows them as long as it is open.
 */
@HiltViewModel
public class HouseholdViewModel @Inject constructor(
    private val session: Session,
    private val filter: FilterChoice,
    private val sync: StockReconciliation,
    private val household: HouseholdRepository,
    /** The time from which an invitation is valid; fixed in tests, otherwise the expiry date drifts in the image. */
    private val clock: Clock = Clock.System,
) : ViewModel(), FilterChoice by filter {

    public val state: StateFlow<AppUiState> = session.state

    init {
        logoutSequence(session) { reset() }
    }

    private val _householdState = MutableStateFlow(HouseholdUiState())

    /** Whoever opens the card gets the household fresh; a short absence keeps it. */
    public val householdState: StateFlow<HouseholdUiState> = _householdState.refreshingOn(flowOf(Unit)) { loadHousehold() }
        .stateIn(viewModelScope, WHILE_SHOWN, _householdState.value)

    /**
     * Without a connection the stored status stands in, with its time („Stand von …“); the
     * actions stay online-only and report the usual error.
     */
    public fun loadHousehold() {
        viewModelScope.launch {
            _householdState.update { it.copy(fetch = Load.Loads) }
            val r = household.refreshHousehold()
            val stored = household.observeHousehold().first()
            _householdState.update {
                when {
                    r is Outcome.Success -> it.copy(
                        fetch = Load.Data(Unit),
                        status = stored.single,
                        inviteCode = null,
                        offlineStatus = null
                    )
                    r is Outcome.Failure && r.transient && stored.state != null ->
                        it.copy(fetch = Load.Data(Unit), status = stored.single, offlineStatus = stored.state)
                    r is Outcome.Failure -> it.copy(fetch = loadError(r))
                    else -> it
                }
            }
        }
    }

    public fun createHouseholdInvite() {
        viewModelScope.launch {
            _householdState.update { it.copy(fetch = Load.Loads) }
            when (val r = household.createHouseholdInvite()) {
                is Outcome.Success -> _householdState.update {
                    it.copy(
                        fetch = Load.Data(Unit),
                        inviteCode = r.data.code,
                        inviteValidUntil = r.data.validSeconds?.let { s -> clock.now() + s * 1000L }
                    )
                }
                is Outcome.Failure -> _householdState.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    /** The step-up dialog; the server names the proof it wants (password or code) on the first try. */
    internal val gate = StepUpGate(viewModelScope) { StepUpKind.PASSWORD }

    /** The open step-up dialog; null = none. */
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt

    /**
     * First step of joining: the server names the inviter, the card asks with that name. The
     * main account will see and change this collection, so nobody should agree blind.
     */
    public fun checkHouseholdInvite(code: String) {
        val trimmed = code.trim()
        viewModelScope.launch {
            _householdState.update { it.copy(fetch = Load.Loads) }
            when (val r = household.checkHouseholdInvite(trimmed)) {
                is Outcome.Success -> _householdState.update {
                    it.copy(fetch = Load.Data(Unit), pendingInvite = PendingInvite(trimmed, r.data))
                }
                is Outcome.Failure -> _householdState.update { it.copy(fetch = redeemError(r)) }
            }
        }
    }

    /**
     * The answer to the question. After a yes, a fresh step-up proof: the main account keeps
     * access to this collection for good, so a stolen token alone must not link it.
     */
    public fun answerHouseholdInvite(yes: Boolean) {
        val invite = _householdState.value.pendingInvite ?: return
        _householdState.update { it.copy(pendingInvite = null) }
        if (yes) gate.run(asked = false) { proof -> redeemWith(invite.code, proof) }
    }

    private suspend fun redeemWith(code: String, proof: StepUpProof): Outcome.Failure? {
        _householdState.update { it.copy(fetch = Load.Loads) }
        return when (val r = household.redeemHouseholdInvite(code, proof)) {
            is Outcome.Success -> {
                _householdState.update { it.copy(fetch = Load.Data(Unit), redeemed = it.redeemed + 1) }
                accountsChanged(inventoryChanged = false)
                null
            }
            is Outcome.Failure -> {
                // A missing or wrong proof stays in the dialog, not on the card.
                _householdState.update { it.copy(fetch = if (stepUpRefusal(r)) Load.Data(Unit) else redeemError(r)) }
                r
            }
        }
    }

    /**
     * For the lockout after failed attempts, the server has promised no
     * dedicated code, only status 429; its message names the wait time and takes precedence.
     */
    private fun redeemError(r: Outcome.Failure): Load.Failure = when {
        r.code == ErrorCode.TOO_MANY_FAILED_ATTEMPTS || (r as? Outcome.Failure.Server)?.status == 429 ->
            loadError(
                r
            ).copy(message = if (r.message.isBlank()) Message.Resource(R.string.household_redeem_locked) else Message.Text(r.message))
        else -> loadError(r)
    }

    /** [subUserId]: unlink a sub-account; [mainUserId]: unlink from this parent account. */
    public fun unlinkHousehold(subUserId: Int? = null, mainUserId: Int? = null) {
        viewModelScope.launch {
            when (val r = household.unlinkHousehold(subUserId, mainUserId)) {
                is Outcome.Success -> accountsChanged(inventoryChanged = true)
                // Without a message, you tap "unlink" and visibly nothing happens.
                is Outcome.Failure -> _householdState.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    /** Hide the hint about an account that's no longer visible. */
    public fun discardSeparateAccount(subUserId: Int) {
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
