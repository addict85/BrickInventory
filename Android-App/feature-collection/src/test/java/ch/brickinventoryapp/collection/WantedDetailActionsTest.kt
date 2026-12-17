package ch.brickinventoryapp.collection

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import ch.brickinventoryapp.collection.ui.WantedItemDetailUiState
import ch.brickinventoryapp.collection.ui.WantedUiState
import ch.brickinventoryapp.collection.ui.screens.WantedItemDetailScreen
import ch.brickinventoryapp.collection.ui.screens.WantedListState
import ch.brickinventoryapp.collection.ui.viewmodel.WantedListActions
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.BrickLinkView
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.ZOOM_DIALOG_TAG
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy

/**
 * The owner's wishlist detail does what its controls say: taking the set over goes through the take-over
 * dialog, a second account of the household takes the entry over, BrickLink opens in the browser and the image
 * opens the zoom. The guest's detail (feature-share) shows the same page without these; here the owner's stay.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  WantedTakeover's onAdopt not calling adoptWantedItem → red „the set goes into the collection …“
 *   B  OwnerPicker's onSelect = {} in WantedItemFacts → red „another account of the household …“
 *   C  WantedItemLinks' buttons with onClick = {} → red „BrickLink opens in the browser“
 *   D  WantedItemImage's clickable without onZoom → red „the image opens the zoom“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WantedDetailActionsTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val calls = mutableListOf<String>()

    private val actions = Proxy.newProxyInstance(
        WantedListActions::class.java.classLoader,
        arrayOf(WantedListActions::class.java),
    ) { proxy, method, args ->
        when (method.name) {
            "equals" -> proxy === args?.get(0)
            "hashCode" -> 0
            else -> {
                calls += method.name + args.orEmpty().take(4).joinToString(",", " ")
                null
            }
        }
    } as WantedListActions

    private val addresses = Proxy.newProxyInstance(AddressRules::class.java.classLoader, arrayOf(AddressRules::class.java)) { _, m, args ->
        when {
            m.name == "external" -> args?.get(0)
            m.returnType == Boolean::class.javaPrimitiveType -> false
            else -> null
        }
    } as AddressRules

    private fun text(id: Int) = compose.activity.getString(id)

    private fun scrollTo(label: String) = compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText(label))

    private fun show() {
        val item =
            WantedItemView(
                "75313-1",
                Condition.NEW,
                name = "AT-AT",
                year = 2021,
                userId = 1,
                currency = CurrencyCode.CHF,
                imageLocal = "/i.jpg"
            )
        val state = WantedListState(
            AppUiState(isLoggedIn = true, currency = CurrencyCode.CHF),
            ScopeUiState(householdMembers = listOf(MemberView(1, "anna", isSelf = true), MemberView(2, "beat"))),
            WantedUiState(wantedItem = listOf(item)),
            WantedItemDetailUiState(
                setNumber = "75313-1",
                catalog = CatalogDetailView(
                    "75313-1",
                    themeName = "Star Wars",
                    bricklink = BrickLinkView(url = "https://www.bricklink.com/x")
                ),
            ),
            StorageUiState(),
        )
        compose.setContent {
            BrickInventoryManagerTheme {
                WantedItemDetailScreen(state, actions, "75313-1", Condition.NEW, ImageLoader(compose.activity), {}, addresses = addresses)
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the set goes into the collection through the take-over dialog`() {
        show()
        scrollTo(text(R.string.wanted_take))
        compose.onNodeWithText(text(R.string.wanted_take)).performClick()
        compose.onNode(hasText(text(R.string.wanted_take)) and hasAnyAncestor(isDialog()) and hasClickAction()).performClick()
        assertTrue("$calls", calls.any { it.startsWith("adoptWantedItem 75313-1,NEW,1") })
    }

    @Test
    fun `another account of the household takes the entry over`() {
        show()
        scrollTo(text(R.string.household_for_account) + ": anna")
        compose.onNodeWithText(text(R.string.household_for_account) + ": anna").performClick()
        compose.onNodeWithText("beat").performClick()
        assertEquals(listOf("moveWantedItem 75313-1,NEW,1,2"), calls.filter { it.startsWith("move") })
    }

    @Test
    fun `BrickLink opens in the browser`() {
        show()
        scrollTo(text(R.string.catalog_buy_bricklink))
        compose.onNodeWithText(text(R.string.catalog_buy_bricklink)).performClick()
        val started = shadowOf(compose.activity).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW to "https://www.bricklink.com/x", started?.action to started?.dataString)
    }

    @Test
    fun `the image opens the zoom`() {
        show()
        compose.onNode(hasContentDescription("AT-AT") and hasClickAction()).performClick()
        compose.onNode(androidx.compose.ui.test.hasTestTag(ZOOM_DIALOG_TAG)).assertExists()
    }
}
