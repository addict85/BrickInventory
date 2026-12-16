package ch.brickinventoryapp.app.nav

import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import ch.brickinventoryapp.app.MoreScreen
import ch.brickinventoryapp.app.ServerAdministration
import ch.brickinventoryapp.app.openOfMore
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ReceivedViewModel
import ch.brickinventoryapp.ui.util.openExtern
import kotlinx.serialization.Serializable

/** The destinations that belong to no area. */
@Serializable
internal sealed interface AppTarget {
    /** Everything that is not an inventory tab — the fifth destination of the bottom bar. */
    @Serializable data object More : AppTarget
}

/** “More” belongs to no area: it leads to all that are not in the bottom bar. */
internal fun NavGraphBuilder.moreTarget(u: TargetEnvironment) {
    val navController = u.navController
    composable<AppTarget.More> {
        val vm = u.activity.app
        val state by vm.state.collectAsStateWithLifecycle()
        val ctx = LocalContext.current
        val received: ReceivedViewModel = hiltViewModel()
        val shares by received.shares.collectAsStateWithLifecycle()
        val addresses = u.addressRules
        u.Tab(stringResource(R.string.nav_more)) {
            MoreScreen(
                onTarget = { target ->
                    // The server administration lives in the web app; its own address, https only.
                    if (target == ServerAdministration) {
                        openExtern(ctx, addresses.external(addresses.own(state.serverUrl, "/#/verwaltung")))
                    } else {
                        navController.openOfMore(target)
                    }
                },
                isAdmin = state.isAdmin,
                onLogout = { removeShares ->
                    val signOut = {
                        vm.logout()
                        u.loggedOut()
                    }
                    // The shares first: each ends its guest session at its server, then the account leaves.
                    if (removeShares) received.removeAll(signOut) else signOut()
                },
                hasShares = shares.isNotEmpty(),
            )
        }
    }
}
