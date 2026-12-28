package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.filled.DeleteForever
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Security
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.account.ui.AccountTarget
import ch.brickinventoryapp.account.ui.viewmodel.DevicesViewModel
import ch.brickinventoryapp.account.ui.viewmodel.PasskeysViewModel
import ch.brickinventoryapp.account.ui.viewmodel.ProfileViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SecondFactorViewModel
import ch.brickinventoryapp.account.ui.viewmodel.StepUpActions
import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.StepUpDialog
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.uishell.auth.NoConfirmation
import ch.brickinventoryapp.uistate.StepUpPrompt

/**
 * The account: profile and password, and the way to its other pages. On one page the sign-in protection, the devices
 * and the deletion stood several screens below the profile, where nobody looked for them.
 */
@Composable
public fun AccountRoute(
    snackbarHostState: SnackbarHostState,
    // Tied to the destination: the profile only lives as long as the page is open.
    profile: ProfileViewModel = hiltViewModel(),
    passkeys: PasskeysViewModel = hiltViewModel(),
    onTarget: (AccountTarget) -> Unit = {},
    onBack: () -> Unit,
) {
    val accountUiState by profile.accountPage.collectAsStateWithLifecycle()
    val passkeysUiState by passkeys.passkeysState.collectAsStateWithLifecycle()
    // The password: a slipped-in tap turned off protection here.
    OverlayGuard()
    Subpage(stringResource(R.string.account_title), snackbarHostState, onBack, width = ReadingWidth.form) {
        AccountCard(
            accountUiState = accountUiState,
            onSave = { b, e, v, n -> profile.saveProfile(b, e, v, n) },
            passkeyCount = passkeysUiState.passkeys.size,
            onPassword = { newValue, revokePasskeys -> profile.changePasswordStepped(newValue, revokePasskeys) },
            onMessageRoute = { profile.accountMessageRoute() },
        )
        StepUpRoute(profile.stepUp.collectAsStateWithLifecycle().value, profile)
        SettingsCard(title = stringResource(R.string.settings_more_pages), icon = Icons.Default.Security) {
            PageLink(Icons.Default.Key, stringResource(R.string.account_security_title)) { onTarget(AccountTarget.AccountSecurity) }
            PageLink(Icons.Default.Devices, stringResource(R.string.tokens_title)) { onTarget(AccountTarget.AccountDevices) }
            PageLink(Icons.Default.DeleteForever, stringResource(R.string.account_deletion_title)) {
                onTarget(AccountTarget.AccountDeletion)
            }
        }
    }
}

/** Second factor and passkeys; a half-set-up factor only lives as long as the page is open. */
@Composable
public fun AccountSecurityRoute(
    snackbarHostState: SnackbarHostState,
    secondFactor: SecondFactorViewModel = hiltViewModel(),
    passkeys: PasskeysViewModel = hiltViewModel(),
    /** The activity's device lock for the second factor. */
    guard: StepGuard = NoConfirmation,
    onBack: () -> Unit,
) {
    val secondFactorUiState by secondFactor.secondFactorState.collectAsStateWithLifecycle()
    val passkeysUiState by passkeys.passkeysState.collectAsStateWithLifecycle()
    OverlayGuard()
    Subpage(stringResource(R.string.account_security_title), snackbarHostState, onBack, width = ReadingWidth.form) {
        SecondFactorCard(
            secondFactorUiState = secondFactorUiState,
            onSetUp = { secondFactor.startSecondFactorSetUp() },
            onConfirm = { secondFactor.confirmSecondFactor(it) },
            onNewCodes = { secondFactor.renewSecondFactorCodes() },
            onTurnOff = { secondFactor.disableSecondFactor() },
            onBack = { secondFactor.secondFactorBack() },
            guard = guard,
        )
        PasskeysCard(passkeysUiState, passkeys)
        StepUpRoute(secondFactor.stepUp.collectAsStateWithLifecycle().value, secondFactor)
        StepUpRoute(passkeys.stepUp.collectAsStateWithLifecycle().value, passkeys)
    }
}

/** The devices signed in to this account. */
@Composable
public fun AccountDevicesRoute(
    snackbarHostState: SnackbarHostState,
    devices: DevicesViewModel = hiltViewModel(),
    onBack: () -> Unit,
) {
    val devicesUiState by devices.devicesState.collectAsStateWithLifecycle()
    OverlayGuard()
    Subpage(stringResource(R.string.tokens_title), snackbarHostState, onBack, width = ReadingWidth.form) {
        DevicesCard(
            uiState = devicesUiState,
            onReload = { devices.loadDevices() },
            onQuestion = { devices.redeemQuestion(it) },
            onConfirm = { devices.redeemConfirm() },
            onCancel = { devices.cancelRedeem() },
            onRelogin = { devices.relogin() },
        )
    }
}

/** Emptying the collection and deleting the account, away from everything one opens the account for daily. */
@Composable
public fun AccountDeletionRoute(
    snackbarHostState: SnackbarHostState,
    profile: ProfileViewModel = hiltViewModel(),
    /** The collection-into-the-trash card; a slot, because it fetches its own ViewModel (TrashViewModel). */
    dataDeletion: @Composable () -> Unit = {},
    onBack: () -> Unit,
) {
    OverlayGuard()
    Subpage(stringResource(R.string.account_deletion_title), snackbarHostState, onBack, width = ReadingWidth.form) {
        dataDeletion()
        DeleteAccountCard(onDelete = profile::deleteAccount)
        StepUpRoute(profile.stepUp.collectAsStateWithLifecycle().value, profile)
    }
}

/** The step-up dialog of one card's ViewModel; only the step that opened it shows one. */
@Composable
internal fun StepUpRoute(prompt: StepUpPrompt?, actions: StepUpActions) {
    prompt?.let {
        StepUpDialog(it, onConfirm = actions::stepUpConfirm, onCancel = actions::stepUpCancel, onPasskey = actions::stepUpPasskey)
    }
}

/** The card behind AccountDeletionRoute's dataDeletion, wired to the trash's ViewModel. */
@Composable
internal fun DeleteAllDataRoute(trash: TrashViewModel = hiltViewModel()) {
    val running = trash.clearing.collectAsStateWithLifecycle().value
    DeleteAllDataCard(running, trash::deleteOwnInventory)
    StepUpRoute(trash.stepUp.collectAsStateWithLifecycle().value, trash)
}
