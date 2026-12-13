package ch.brickinventoryapp.share.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import ch.brickinventoryapp.share.ui.screens.ReceivedScreen
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.screens.ShareScreen
import ch.brickinventoryapp.share.ui.viewmodel.ReceivedViewModel
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel

/** Shares need only the back stack: no session, no account, no tab bar. */
public interface ShareNavigation {
    public val navController: NavHostController
}

/** The guest destinations: a link's code step, „Shared with me“ and one share. */
public fun NavGraphBuilder.shareGraph(navigation: ShareNavigation) {
    val nav = navigation.navController
    composable<ShareTarget.Redeem> {
        val vm: RedeemViewModel = hiltViewModel()
        val state by vm.state.collectAsStateWithLifecycle()
        LaunchedEffect(state.confirmed) {
            state.confirmed?.let { id -> nav.navigate(ShareTarget.View(id)) { popUpTo<ShareTarget.Redeem> { inclusive = true } } }
        }
        RedeemScreen(state, vm::requestCode, vm::confirm, onBack = { nav.popBackStack() })
    }
    composable<ShareTarget.Received> {
        val vm: ReceivedViewModel = hiltViewModel()
        val shares by vm.shares.collectAsStateWithLifecycle()
        ReceivedScreen(shares, onOpen = { nav.navigate(ShareTarget.View(it)) }, onRemove = vm::remove, onBack = { nav.popBackStack() })
    }
    composable<ShareTarget.View> {
        val vm: ShareViewModel = hiltViewModel()
        val received: ReceivedViewModel = hiltViewModel()
        val state by vm.state.collectAsStateWithLifecycle()
        ShareScreen(
            state,
            vm,
            onRemove = {
                received.remove(vm.id)
                nav.popBackStack()
            },
            onBack = { nav.popBackStack() },
        )
    }
}

/** Whether this device holds a confirmed share: setup offers „Open a shared collection“ only then. */
@Composable
public fun hasReceivedShares(): Boolean {
    val vm: ReceivedViewModel = hiltViewModel()
    val shares by vm.shares.collectAsStateWithLifecycle()
    return shares.isNotEmpty()
}
