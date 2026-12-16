package ch.brickinventoryapp.share.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.share.ui.screens.GuestComponentScreen
import ch.brickinventoryapp.share.ui.screens.GuestEnv
import ch.brickinventoryapp.share.ui.screens.GuestWantedScreen
import ch.brickinventoryapp.share.ui.screens.ReceivedScreen
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.screens.ShareAreaRoute
import ch.brickinventoryapp.share.ui.screens.ShareScreen
import ch.brickinventoryapp.share.ui.screens.SharedSetScreen
import ch.brickinventoryapp.share.ui.viewmodel.ReceivedViewModel
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.share.ui.viewmodel.SharedComponentViewModel
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetState
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetViewModel
import ch.brickinventoryapp.share.ui.viewmodel.SharedWantedViewModel
import ch.brickinventoryapp.share.ui.viewmodel.address
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** Shares need only the back stack: no session, no account, no tab bar of the account. */
public interface ShareNavigation {
    public val navController: NavHostController

    /** What of a share's addresses may go to the browser. */
    public val addressRules: AddressRules

    /** A share's instruction in the app's PDF viewer, which lies in another area; [address] only names it. */
    public fun openSharedPdf(pdf: SharedPdf, address: String, title: String)
}

/** The guest destinations: a link's code step, „Shared with me“, one share and its detail pages. */
public fun NavGraphBuilder.shareGraph(navigation: ShareNavigation) {
    val nav = navigation.navController
    composable<ShareTarget.Redeem> {
        val vm: RedeemViewModel = hiltViewModel()
        val state by vm.state.collectAsStateWithLifecycle()
        LaunchedEffect(state.confirmed) {
            state.confirmed?.let { id -> nav.navigate(ShareTarget.View(id)) { popUpTo<ShareTarget.Redeem> { inclusive = true } } }
        }
        RedeemScreen(state, vm::requestCode, vm::confirm, onBack = { nav.popBackStack() }, onTypePin = vm::typePin)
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
        val env = rememberGuestEnv(vm.id, state.share)
        ShareScreen(
            state,
            onSelect = vm::select,
            onRetry = vm::open,
            onRemove = {
                received.remove(vm.id)
                nav.popBackStack()
            },
            onBack = { nav.popBackStack() },
        ) { view ->
            ShareAreaRoute(vm, view, env, NavGuestOpen(nav, vm.id))
        }
    }
    composable<ShareTarget.SetDetail> {
        val vm: SharedSetViewModel = hiltViewModel()
        val detail by vm.detail.collectAsStateWithLifecycle()
        val history by vm.history.collectAsStateWithLifecycle()
        val purchases by vm.purchases.collectAsStateWithLifecycle()
        SharedSetScreen(
            SharedSetState(detail, history, purchases),
            vm.setNumber,
            rememberGuestEnv(vm.id),
            navigation.addressRules,
            onOpenPdf = { i ->
                val pdf = vm.pdf(i)
                navigation.openSharedPdf(pdf, pdf.address(), i.description.orEmpty())
            },
            onRetry = vm::retry,
            onBack = { nav.popBackStack() },
        )
    }
    composable<ShareTarget.ComponentDetail> {
        val vm: SharedComponentViewModel = hiltViewModel()
        val usage by vm.usage.collectAsStateWithLifecycle()
        GuestComponentScreen(
            usage,
            vm.number,
            rememberGuestEnv(vm.id),
            onOpenSet = { nav.navigate(ShareTarget.SetDetail(vm.id, it)) },
            onRetry = vm::retry,
            onBack = { nav.popBackStack() },
        )
    }
    composable<ShareTarget.WantedDetail> {
        val vm: SharedWantedViewModel = hiltViewModel()
        val detail by vm.detail.collectAsStateWithLifecycle()
        GuestWantedScreen(detail, vm.setNumber, vm.condition, rememberGuestEnv(vm.id), navigation.addressRules, vm::retry) {
            nav.popBackStack()
        }
    }
}

/** Where a guest's tap leads: the share's detail pages. */
public interface GuestOpen {
    public fun set(setNumber: String)

    public fun part(partNumber: String, colorId: Int)

    public fun minifig(figNumber: String)

    public fun wanted(setNumber: String, condition: String)
}

/** The detail pages on the share's back stack. */
private class NavGuestOpen(private val nav: NavHostController, private val id: String) : GuestOpen {
    override fun set(setNumber: String) = nav.navigate(ShareTarget.SetDetail(id, setNumber))

    override fun part(partNumber: String, colorId: Int) = nav.navigate(ShareTarget.ComponentDetail(id, partNumber, colorId))

    override fun minifig(figNumber: String) = nav.navigate(ShareTarget.ComponentDetail(id, figNumber))

    override fun wanted(setNumber: String, condition: String) = nav.navigate(ShareTarget.WantedDetail(id, setNumber, condition))
}

/** The share's stored label and its images, for a destination that has no share page of its own. */
@HiltViewModel
internal class GuestImagesViewModel @Inject constructor(
    private val repository: ShareRepository,
    private val content: SharedContent,
) : ViewModel() {
    fun share(id: String): ReceivedShare? = repository.shares.value.firstOrNull { it.id == id }

    suspend fun image(id: String, address: String): ByteArray? = content.image(id, address)
}

/**
 * The owner's composables take a server address and an image loader; for a guest both lead to the share's
 * server with the guest session (guestImageLoader). [fresh] is the share as the latest info answered.
 */
@Composable
private fun rememberGuestEnv(id: String, fresh: ReceivedShare? = null): GuestEnv {
    val images: GuestImagesViewModel = hiltViewModel()
    val share = fresh ?: images.share(id)
    val context = LocalContext.current
    val base = "https://${share?.host.orEmpty()}"
    val loader = remember(id, base) { guestImageLoader(context.applicationContext, base) { images.image(id, it) } }
    return remember(loader, share) {
        GuestEnv(base, loader, share?.currency ?: CurrencyCode.NONE, showPrices = share?.showPurchasePrices == true)
    }
}

/** Whether this device holds a confirmed share: setup offers „Open a shared collection“ only then. */
@Composable
public fun hasReceivedShares(): Boolean {
    val vm: ReceivedViewModel = hiltViewModel()
    val shares by vm.shares.collectAsStateWithLifecycle()
    return shares.isNotEmpty()
}
