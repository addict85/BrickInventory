package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.share.ui.GuestOpen
import ch.brickinventoryapp.share.ui.guestImageLoader
import ch.brickinventoryapp.share.ui.screens.GuestEnv
import ch.brickinventoryapp.share.ui.screens.ShareAreaRoute
import ch.brickinventoryapp.share.ui.screens.ShareScreen
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme

/** Records where a guest's taps lead, instead of a back stack. */
internal class OpenRecorder : GuestOpen {
    val opened = mutableListOf<String>()
    override fun set(setNumber: String) {
        opened += "set $setNumber"
    }
    override fun part(partNumber: String, colorId: Int) {
        opened += "part $partNumber $colorId"
    }
    override fun minifig(figNumber: String) {
        opened += "minifig $figNumber"
    }
    override fun wanted(setNumber: String, condition: String) {
        opened += "wanted $setNumber $condition"
    }
}

/** A share's page as the graph puts it together: the real ViewModel, the frame and the open area. */
internal class GuestHarness(
    private val compose: ComposeContentTestRule,
    private val activity: () -> ComponentActivity,
    val server: FakeShares = FakeShares(),
) {
    val open = OpenRecorder()
    var removed = 0

    fun text(id: Int, vararg args: Any): String = activity().getString(id, *args)

    fun env(showPrices: Boolean = server.share.showPurchasePrices) = GuestEnv(
        "https://brick.example",
        guestImageLoader(activity(), "https://brick.example") { server.image("s1", it) },
        server.share.currency,
        showPrices,
    )

    fun show(): ShareViewModel {
        val vm = ShareViewModel(server, server, SavedStateHandle(mapOf("id" to "s1")))
        val env = env()
        compose.setContent {
            BrickInventoryManagerTheme {
                val state by vm.state.collectAsStateWithLifecycle()
                ShareScreen(
                    state,
                    vm::select,
                    vm::open,
                    onRemove = { removed++ },
                    onBack = {}
                ) { view -> ShareAreaRoute(vm, view, env, open) }
            }
        }
        compose.waitForIdle()
        return vm
    }
}
