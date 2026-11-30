package ch.brickinventoryapp.login.ui.viewmodel

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.login.ui.LoginUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * What the sign-in page's collaborators share: one state, so that signing out empties every form
 * at once, and the ViewModel's scope, bound to the sign-in subgraph — a QR pairing keeps running
 * while setup gives way to the sign-in screen.
 */
internal class LoginPage(
    val state: MutableStateFlow<LoginUiState>,
    val scope: CoroutineScope,
    val steps: LoginSession,
    val account: AccountRepository,
)
