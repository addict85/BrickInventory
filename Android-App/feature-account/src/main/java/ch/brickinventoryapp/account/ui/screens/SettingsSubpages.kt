package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.account.ui.viewmodel.CsvUploadViewModel
import ch.brickinventoryapp.account.ui.viewmodel.HouseholdViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.viewmodel.DevicesSettingsViewModel
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.StepUpDialog
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.components.UndoMessage
import ch.brickinventoryapp.ui.theme.ReadingWidth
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
