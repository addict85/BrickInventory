package ch.brickinventoryapp.account.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import ch.brickinventoryapp.account.ui.screens.AccountDeletionRoute
import ch.brickinventoryapp.account.ui.screens.AccountDevicesRoute
import ch.brickinventoryapp.account.ui.screens.AccountRoute
import ch.brickinventoryapp.account.ui.screens.AccountSecurityRoute
import ch.brickinventoryapp.account.ui.screens.CsvImportRoute
import ch.brickinventoryapp.account.ui.screens.DeleteAllDataRoute
import ch.brickinventoryapp.account.ui.screens.HouseholdRoute
import ch.brickinventoryapp.account.ui.screens.LocationsRoute
import ch.brickinventoryapp.account.ui.screens.PriceAlarmsRoute
import ch.brickinventoryapp.account.ui.screens.SettingsRoute
import ch.brickinventoryapp.account.ui.screens.SharesRoute
import ch.brickinventoryapp.account.ui.screens.TrashRoute
import ch.brickinventoryapp.account.ui.viewmodel.AccountDesignViewModel
import ch.brickinventoryapp.account.ui.viewmodel.CsvUploadViewModel
import ch.brickinventoryapp.account.ui.viewmodel.HouseholdViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SharesViewModel
import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceViewModel
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import ch.brickinventoryapp.ui.ScrollPositionKeeper
import ch.brickinventoryapp.uishell.navigation.AreaEnvironment

/**
 * What the settings need from the app: design and certificate live with the
 * Activity, because their notice sits above every screen, or because they
 * decide the whole app's theme.
 */
public interface AccountNavigation : AreaEnvironment {
    public val appearance: AppearanceViewModel
    public val trust: TrustViewModel

    /** The activity's device lock: new recovery codes and a new key open only behind it. */
    public val stepGuard: StepGuard

    /** Entering a different server; that belongs to sign-in. */
    public fun openSetup()

    public fun openSet(setNumber: String)
}

/** Settings and its subpages. */
public fun NavGraphBuilder.accountGraph(navigation: AccountNavigation) {
    settingsTarget(navigation)
    subpages(navigation)
}

private fun NavGraphBuilder.settingsTarget(navigation: AccountNavigation) {
    composable<AccountTarget.Settings> {
        // One state per visit; only ScrollMemory (the keeper below) remembers the position.
        val settingsScrollState = remember { ScrollState(0) }
        // SettingsViewModel loads the settings while observing, AccountDesignViewModel the design;
        // household, vouchers, profile and devices are each fetched by their own subpage when opened.
        navigation.Tab(stringResource(R.string.nav_settings)) {
            ScrollPositionKeeper(
                AccountTarget.Settings.rollKey,
                settingsScrollState,
                navigation.scrollMemory
            )
            SettingsRoute(
                vm = hiltViewModel<SettingsViewModel>(),
                account = hiltViewModel<AccountDesignViewModel>(),
                onServerSwitch = navigation::openSetup,
                // The one way to the account page; the other categories sit on "More" (MoreScreen.kt).
                onAccount = { navigation.navController.navigate(AccountTarget.Account) },
                scrollState = settingsScrollState,
                appearance = navigation.appearance,
                trust = navigation.trust,
            )
        }
    }
}

/**
 * The settings' subpages, without a bottom bar: a subpage carries a
 * back arrow and brings its own snackbar host.
 */
private fun NavGraphBuilder.subpages(navigation: AccountNavigation) {
    val navController = navigation.navController
    val snackbarHostState = navigation.snackbar
    composable<AccountTarget.PriceAlarms> {
        val state by navigation.session.collectAsStateWithLifecycle()
        PriceAlarmsRoute(
            vm = hiltViewModel<SettingsViewModel>(),
            imageLoader = navigation.images,
            serverUrl = state.serverUrl,
            snackbarHostState = snackbarHostState,
            // The same detail view as from the gallery and finances — a
            // second route there would be a second place for the same
            // rules.
            onSetClick = navigation::openSet,
            onBack = { navController.popBackStack() },
        )
    }

    composable<AccountTarget.StorageLocations> {
        LocationsRoute(hiltViewModel<SettingsViewModel>(), snackbarHostState) { navController.popBackStack() }
    }

    composable<AccountTarget.Household> {
        HouseholdRoute(hiltViewModel<HouseholdViewModel>(), snackbarHostState) { navController.popBackStack() }
    }

    composable<AccountTarget.CsvImport> {
        CsvImportRoute(hiltViewModel<CsvUploadViewModel>(), snackbarHostState) { navController.popBackStack() }
    }

    composable<AccountTarget.Trash> {
        TrashRoute(hiltViewModel<TrashViewModel>(), snackbarHostState) { navController.popBackStack() }
    }

    composable<AccountTarget.Shares> {
        SharesRoute(hiltViewModel<SharesViewModel>(), snackbarHostState) { navController.popBackStack() }
    }

    composable<AccountTarget.Account> {
        AccountRoute(snackbarHostState, onTarget = { navController.navigate(it) }) { navController.popBackStack() }
    }

    composable<AccountTarget.AccountSecurity> {
        AccountSecurityRoute(snackbarHostState, guard = navigation.stepGuard) { navController.popBackStack() }
    }

    composable<AccountTarget.AccountDevices> {
        AccountDevicesRoute(snackbarHostState) { navController.popBackStack() }
    }

    composable<AccountTarget.AccountDeletion> {
        AccountDeletionRoute(snackbarHostState, dataDeletion = { DeleteAllDataRoute() }) { navController.popBackStack() }
    }
}
