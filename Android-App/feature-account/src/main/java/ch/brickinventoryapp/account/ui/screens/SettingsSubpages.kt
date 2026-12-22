package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.account.ui.viewmodel.CsvUploadViewModel
import ch.brickinventoryapp.account.ui.viewmodel.DevicesViewModel
import ch.brickinventoryapp.account.ui.viewmodel.HouseholdViewModel
import ch.brickinventoryapp.account.ui.viewmodel.PasskeysViewModel
import ch.brickinventoryapp.account.ui.viewmodel.ProfileViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SecondFactorViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.account.ui.viewmodel.StepUpActions
import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.viewmodel.DevicesSettingsViewModel
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.StepUpDialog
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.components.UndoMessage
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.uishell.auth.NoConfirmation
import ch.brickinventoryapp.uistate.StepUpPrompt
import coil3.ImageLoader

/**
 * The settings' subpages: one page per category with a title and
 * back arrow, so the rare doesn't take as much space as the frequent. The
 * cards for each category live in Einstellungen*.kt.
 */

/** The notification switch wired up with the device settings. */
@Composable
internal fun PriceAlertToggleRoute(device: DevicesSettingsViewModel = hiltViewModel()) {
    val alertsOn by device.alarmMessagesEnabled.collectAsStateWithLifecycle()
    PriceAlertCard(alertsOn, device::alarmMessages)
}

/**
 * Price alerts — the overview and the notification switch on one page: two cards
 * with almost the same name would be two categories, and the switch sits where
 * one looks for it.
 */
@Composable
public fun PriceAlarmsRoute(
    vm: SettingsViewModel,
    imageLoader: ImageLoader,
    serverUrl: String,
    snackbarHostState: SnackbarHostState,
    onSetClick: (String) -> Unit,
    onBack: () -> Unit,
    /** The notification switch; as a slot, because it fetches its own ViewModel. */
    reportToggle: @Composable () -> Unit = { PriceAlertToggleRoute() },
) {
    val overview by vm.alarmOverview.collectAsStateWithLifecycle()
    val alarmGone = vm.alarmDelete.value.collectAsStateWithLifecycle().value
    UndoMessage(
        alarmGone,
        stringResource(R.string.alerts_deleted, alarmGone?.name ?: alarmGone?.setNumber.orEmpty()),
        snackbarHostState,
        vm.alarmDelete::undo,
        vm.alarmDelete::execute,
    )
    Subpage(
        stringResource(R.string.alerts_group),
        snackbarHostState,
        onBack,
        width = ReadingWidth.form
    ) {
        reportToggle()
        PriceAlarmsCard(overview, vm, imageLoader, serverUrl, onSetClick)
    }
}

/** Storage locations. */
@Composable
public fun LocationsRoute(
    vm: SettingsViewModel,
    snackbarHostState: SnackbarHostState,
    onBack: () -> Unit,
) {
    val storage by vm.storageState.collectAsStateWithLifecycle()
    val gone = vm.locationRoute.value.collectAsStateWithLifecycle().value
    UndoMessage(
        gone,
        stringResource(R.string.vm_set_deleted, gone?.name.orEmpty()),
        snackbarHostState,
        vm.locationRoute::undo,
        vm.locationRoute::execute
    )
    Subpage(stringResource(R.string.storage_manage), snackbarHostState, onBack) {
        LocationsCard(storage, vm)
    }
}

/** Household: link accounts. */
@Composable
public fun HouseholdRoute(
    vm: HouseholdViewModel,
    snackbarHostState: SnackbarHostState,
    onBack: () -> Unit,
) {
    val household by vm.householdState.collectAsStateWithLifecycle()
    val stepUp by vm.stepUp.collectAsStateWithLifecycle()
    // Redeem invitation and unlink accounts: no tap through an overlay.
    OverlayGuard()
    Subpage(stringResource(R.string.household_title), snackbarHostState, onBack) {
        HouseholdCard(
            state = household,
            onCreateInvite = { vm.createHouseholdInvite() },
            onRedeemInvite = { code -> vm.checkHouseholdInvite(code) },
            onAnswerInvite = vm::answerHouseholdInvite,
            onUnlink = { id -> vm.unlinkHousehold(subUserId = id) },
            onUnlinkParent = { id -> vm.unlinkHousehold(mainUserId = id) },
            onDiscard = { id -> vm.discardSeparateAccount(id) },
        )
        // Without a passkey button: the code or a recovery code proves the factor here.
        stepUp?.let { StepUpDialog(it, onConfirm = vm.gate::confirm, onCancel = vm.gate::cancel) }
    }
}

/** Account and signed-in devices — both concern access. */
@Composable
public fun AccountRoute(
    snackbarHostState: SnackbarHostState,
    // Tied to the destination: profile, devices and a half-set-up
    // second factor only live as long as the page is open. One ViewModel per card.
    profile: ProfileViewModel = hiltViewModel(),
    devices: DevicesViewModel = hiltViewModel(),
    secondFactor: SecondFactorViewModel = hiltViewModel(),
    passkeys: PasskeysViewModel = hiltViewModel(),
    /** The collection-into-the-trash card; a slot, because it fetches its own ViewModel (TrashViewModel). */
    dataDeletion: @Composable () -> Unit = {},
    /** The activity's device lock for the second factor. */
    guard: StepGuard = NoConfirmation,
    onBack: () -> Unit,
) {
    val accountUiState by profile.accountPage.collectAsStateWithLifecycle()
    val devicesUiState by devices.devicesState.collectAsStateWithLifecycle()
    val secondFactorUiState by secondFactor.secondFactorState.collectAsStateWithLifecycle()
    val passkeysUiState by passkeys.passkeysState.collectAsStateWithLifecycle()
    // Each card loads while its state is observed;
    // the design moved to the settings, next to the other choices that follow the account.
    // Password, second factor, devices: a slipped-in tap turned off protection here.
    OverlayGuard()
    Subpage(
        stringResource(R.string.account_title),
        snackbarHostState,
        onBack,
        width = ReadingWidth.form
    ) {
        AccountCard(
            accountUiState = accountUiState,
            onSave = { b, e, v, n -> profile.saveProfile(b, e, v, n) },
            passkeyCount = passkeysUiState.passkeys.size,
            onPassword = { newValue, revokePasskeys -> profile.changePasswordStepped(newValue, revokePasskeys) },
            onMessageRoute = { profile.accountMessageRoute() },
        )
        SecondFactorCard(
            secondFactorUiState = secondFactorUiState,
            onSetUp = { secondFactor.setUpSecondFactorOne() },
            onConfirm = { secondFactor.confirmSecondFactor(it) },
            onNewCodes = { secondFactor.renewSecondFactorCodes() },
            onTurnOff = { secondFactor.disableSecondFactor() },
            onBack = { secondFactor.secondFactorBack() },
            guard = guard,
        )
        PasskeysCard(passkeysUiState, passkeys)
        StepUpRoute(profile.stepUp.collectAsStateWithLifecycle().value, profile)
        StepUpRoute(secondFactor.stepUp.collectAsStateWithLifecycle().value, secondFactor)
        StepUpRoute(passkeys.stepUp.collectAsStateWithLifecycle().value, passkeys)
        DevicesCard(
            uiState = devicesUiState,
            onReload = { devices.loadDevices() },
            onQuestion = { devices.redeemQuestion(it) },
            onConfirm = { devices.redeemConfirm() },
            onCancel = { devices.cancelRedeem() },
            onRelogin = { devices.relogin() },
        )
        dataDeletion()
        DeleteAccountCard(onDelete = profile::deleteAccount)
    }
}

/** The step-up dialog of one card's ViewModel; only the step that opened it shows one. */
@Composable
internal fun StepUpRoute(prompt: StepUpPrompt?, actions: StepUpActions) {
    prompt?.let {
        StepUpDialog(it, onConfirm = actions::stepUpConfirm, onCancel = actions::stepUpCancel, onPasskey = actions::stepUpPasskey)
    }
}

/** The card behind AccountRoute's dataDeletion, wired to the trash's ViewModel. */
@Composable
internal fun DeleteAllDataRoute(trash: TrashViewModel = hiltViewModel()) {
    val running = trash.clearing.collectAsStateWithLifecycle().value
    DeleteAllDataCard(running, trash::deleteOwnInventory)
    StepUpRoute(trash.stepUp.collectAsStateWithLifecycle().value, trash)
}

/** CSV import. */
@Composable
internal fun CsvImportRoute(
    vm: CsvUploadViewModel,
    snackbarHostState: SnackbarHostState,
    onBack: () -> Unit,
) {
    val csvState by vm.csvUploadState.collectAsStateWithLifecycle()
    Subpage(stringResource(R.string.csv_upload_title), snackbarHostState, onBack) {
        CsvImportCard(
            csvState = csvState,
            onFile = { kind, uri -> vm.loadCsvHigh(kind, FileRef(uri.toString())) },
            onClose = { vm.csvUploadRoute() },
            onExport = vm::exportZip,
        )
    }
}
