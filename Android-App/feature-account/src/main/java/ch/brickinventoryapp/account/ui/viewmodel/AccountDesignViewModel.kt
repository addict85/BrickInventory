package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.AccountDesignUiState
import ch.brickinventoryapp.account.ui.DesignChoice
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.DesignState
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.failed
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.withoutError
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The account's own design on the settings page. Apart from the account page, because the settings
 * show it beside the device's choices and open neither profile nor devices.
 */
@HiltViewModel
public class AccountDesignViewModel @Inject constructor(
    private val account: AccountRepository,
    private val session: Session,
) : ViewModel() {

    private val _designState = MutableStateFlow(AccountDesignUiState())

    /** Loads the design while the settings page observes it. */
    internal val designPage: StateFlow<AccountDesignUiState> = _designState.refreshingOn(flowOf(Unit)) { loadDesign() }
        .stateIn(viewModelScope, WHILE_SHOWN, _designState.value)

    /** With a token, /settings/theme delivers THIS account's design plus the default. */
    internal fun loadDesign() {
        viewModelScope.launch {
            val r = account.getAppTheme()
            if (r is Outcome.Success) _designState.update { it.copy(design = designChoice(r.data)) }
        }
    }

    /**
     * Choose your own design; null means the admin's default. The response names
     * the effective design, and it applies right away across the whole app.
     */
    internal fun chooseDesign(own: Design?) {
        viewModelScope.launch {
            when (val r = account.setOwnDesign(own)) {
                is Outcome.Success -> {
                    r.data.effective?.let(session::setDesign)
                    _designState.update { it.copy(design = designChoice(r.data), save = it.save.withoutError()) }
                }
                is Outcome.Failure -> _designState.update { it.copy(save = failed(r)) }
            }
        }
    }

    /** Without `default` the server is older and knows no per-account design: then no choice. */
    private fun designChoice(a: DesignState) =
        a.default?.let { DesignChoice(a.effective ?: it, it, a.own) }
}
