package ch.brickinventoryapp.share.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.share.ui.screens.ReceivedScreen
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.screens.ShareScreen
import ch.brickinventoryapp.share.ui.screens.SharedSetScreen
import ch.brickinventoryapp.share.ui.viewmodel.ReceivedViewModel
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetViewModel
import ch.brickinventoryapp.share.ui.viewmodel.address

/** Shares need only the back stack: no session, no account, no tab bar. */
public interface ShareNavigation {
    public val navController: NavHostController

    /** What of a share's addresses may go to the browser. */
    public val addressRules: AddressRules

    /** A share's instruction in the app's PDF viewer, which lies in another area; [address] only names it. */
    public fun openSharedPdf(pdf: SharedPdf, address: String, title: String)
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
            onOpenSet = { nav.navigate(ShareTarget.SetDetail(vm.id, it)) },
        )
    }
    composable<ShareTarget.SetDetail> {
        val vm: SharedSetViewModel = hiltViewModel()
        val state by vm.state.collectAsStateWithLifecycle()
        SharedSetScreen(
            state,
            vm.setNumber,
            vm::image,
            navigation.addressRules::external,
            onOpenPdf = { i ->
                val pdf = vm.pdf(i)
                navigation.openSharedPdf(pdf, pdf.address(), i.description.orEmpty())
            },
            onRetry = vm::retry,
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
