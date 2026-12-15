package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.share.ui.GuestOpen
import ch.brickinventoryapp.share.ui.guestImageLoader
import ch.brickinventoryapp.share.ui.screens.GuestDetailsEnv
import ch.brickinventoryapp.share.ui.screens.GuestEnv
import ch.brickinventoryapp.share.ui.screens.ShareAreaRoute
import ch.brickinventoryapp.share.ui.screens.ShareScreen
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import java.lang.reflect.Proxy

/** Records where a guest's taps lead, instead of a back stack. */
internal class OpenRecorder : GuestOpen {
    val opened = mutableListOf<String>()
    override fun set(setNumber: String) {
        opened += "set $setNumber"
    }
    override fun wanted(setNumber: String, condition: String) {
        opened += "wanted $setNumber $condition"
    }
    override fun manual(number: String, colorId: Int?) {
        opened += "manual $number ${colorId ?: ""}".trim()
    }
}

/** Lets every https address go to the browser, as the app's rules do for a public page. */
internal val testAddresses: AddressRules = Proxy.newProxyInstance(
    AddressRules::class.java.classLoader,
    arrayOf(AddressRules::class.java)
) { _, method, args ->
    when {
        method.name == "external" -> (args?.get(0) as? String)?.takeIf { it.startsWith("https://") }
        method.returnType == Boolean::class.javaPrimitiveType -> false
        else -> null
    }
} as AddressRules

/** A share's page as the graph puts it together: the real ViewModel, the frame and the open area. */
internal class GuestHarness(
    private val compose: ComposeContentTestRule,
    private val activity: () -> ComponentActivity,
    val server: FakeShares = FakeShares(),
) {
    val open = OpenRecorder()
    val pdfs = mutableListOf<SharedPdf>()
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
                ShareScreen(state, vm::select, vm::open, onRemove = { removed++ }) { view ->
                    ShareAreaRoute(vm, view, env, GuestDetailsEnv(open, testAddresses) { pdf, _ -> pdfs += pdf })
                }
            }
        }
        compose.waitForIdle()
        return vm
    }
}
