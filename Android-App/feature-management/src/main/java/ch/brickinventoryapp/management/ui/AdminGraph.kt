package ch.brickinventoryapp.management.ui

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.management.ui.screens.MonitoringRoute
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.uishell.auth.StepLock
import ch.brickinventoryapp.uishell.navigation.AreaEnvironment

/** Management needs what every area gets, and the activity's step guard for the admin page. */
public interface ManagementNavigation : AreaEnvironment {
    public val stepGuard: StepGuard
}

/** Die Verwalterseite. */
public fun NavGraphBuilder.managementGraph(navigation: ManagementNavigation) {
    composable<ManagementTarget.Monitoring> {
        // If admin rights are lost, the page leaves on its own instead of continuing to collect 403s.
        val state by navigation.session.collectAsStateWithLifecycle()
        LaunchedEffect(state.isAdmin) { if (!state.isAdmin) navigation.navController.popBackStack() }
        navigation.Tab(stringResource(R.string.nav_monitoring)) {
            // Admin actions only after the device lock; no tap through an overlay.
            OverlayGuard()
            StepLock(stringResource(R.string.step_admin), navigation.stepGuard, StepAction.ADMIN) {
                MonitoringRoute(appTheme = state.appTheme, onSettingsNew = { navigation.loadSettings() })
            }
        }
    }
}
