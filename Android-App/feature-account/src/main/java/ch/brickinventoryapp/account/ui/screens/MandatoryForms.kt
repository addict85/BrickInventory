package ch.brickinventoryapp.account.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.account.ui.viewmodel.ProfileViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SecondFactorViewModel
import ch.brickinventoryapp.auth.StepGuard

/**
 * The forms that lie above everything until the account is usable: a start password to replace, then a second
 * factor an administrator must set up. The area fetches its own ViewModels, so the app only says when they apply.
 */
@Composable
public fun MandatoryFormsRoute(
    startPassword: Boolean,
    factorRequired: Boolean,
    onFactorConfigured: () -> Unit,
    onLogout: () -> Unit,
    guard: StepGuard,
) {
    if (startPassword) {
        StartPasswordRoute(onLogout)
    } else if (factorRequired) {
        SecondFactorRequiredRoute(onFactorConfigured, onLogout, guard)
    }
}

@Composable
private fun StartPasswordRoute(onLogout: () -> Unit, profile: ProfileViewModel = hiltViewModel()) {
    val accountUiState by profile.accountState.collectAsStateWithLifecycle()
    StartPasswordForm(
        accountUiState = accountUiState,
        onReplace = { old, newValue, code -> profile.changePassword(old, newValue, code) },
        onLogout = onLogout,
    )
}

@Composable
private fun SecondFactorRequiredRoute(
    onFactorConfigured: () -> Unit,
    onLogout: () -> Unit,
    guard: StepGuard,
    factor: SecondFactorViewModel = hiltViewModel(),
) {
    val factorState by factor.secondFactorState.collectAsStateWithLifecycle()
    SecondFactorRequiredForm(
        uiState = factorState,
        onSetUp = factor::startSecondFactorSetUp,
        onConfirm = factor::confirmSecondFactor,
        onNext = {
            factor.secondFactorBack()
            onFactorConfigured()
        },
        onLogout = {
            factor.secondFactorBack()
            onLogout()
        },
        guard = guard,
    )
}
