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
public fun MandatoryForms(
    startPassword: Boolean,
    factorRequired: Boolean,
    onFactorConfigured: () -> Unit,
    onLogout: () -> Unit,
    guard: StepGuard,
) {
    if (startPassword) {
        val profile = hiltViewModel<ProfileViewModel>()
        val accountUiState by profile.accountState.collectAsStateWithLifecycle()
        StartPasswordMask(
            accountUiState = accountUiState,
            onReplace = { old, newValue, code -> profile.changePassword(old, newValue, code) },
            onLogout = onLogout,
        )
    } else if (factorRequired) {
        val factor = hiltViewModel<SecondFactorViewModel>()
        val factorState by factor.secondFactorState.collectAsStateWithLifecycle()
        SecondFactorRequiredMask(
            uiState = factorState,
            onSetUp = factor::setUpSecondFactorOne,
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
}
