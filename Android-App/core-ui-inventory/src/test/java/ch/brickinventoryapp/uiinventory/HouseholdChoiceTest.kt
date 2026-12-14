package ch.brickinventoryapp.uiinventory

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.model.domain.AccountView
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.ui.OwnerBadges
import ch.brickinventoryapp.uiinventory.ui.OwnerPicker
import ch.brickinventoryapp.uiinventory.ui.ScopeFilterRow
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The household choices of the inventory views and the capture dialogs: whose and where a list shows, and for
 * which account something is entered. Rendered and tapped; the callbacks are what the screens send on.
 *
 * Counter-checks (each alone, seen red):
 *   ScopeFilterChip with neither sanitize nor the label fallback (the raw ID as label) → red „an unlinked
 *     account falls back to all accounts“
 *   LocationFilterChip without `if (o.location != value)` → red „choosing the current location again sends nothing“
 *   OwnerPicker without `if (members.size < 2) return` → red „a single account has nothing to choose“
 */
@RunWith(RobolectricTestRunner::class)
class HouseholdChoiceTest {

    @get:Rule
    val compose = createComposeRule()

    private val me = MemberView(id = 1, username = "ich", isSelf = true)
    private val lea = MemberView(id = 7, username = "lea")
    private val chosen = mutableListOf<String>()

    private fun filterRow(members: List<MemberView>, current: String, locations: List<LocationView> = emptyList(), place: String = "") =
        compose.setContent {
            BrickInventoryManagerTheme {
                ScopeFilterRow(
                    members = members,
                    current = current,
                    onSelect = { chosen += "account:$it" },
                    storageLocations = locations,
                    storageCurrent = place,
                    onStorageSelect = { chosen += "place:$it" },
                )
            }
        }

    @Test
    fun `the account filter offers all, own and each sub-account`() {
        filterRow(listOf(me, lea), current = "own")
        compose.onNodeWithText("Own").performClick()
        compose.onNodeWithText("lea").performClick()
        assertEquals(listOf("account:7"), chosen)
    }

    @Test
    fun `an unlinked account falls back to all accounts`() {
        filterRow(listOf(me, lea), current = "99")
        compose.onNodeWithText("All accounts").assertIsDisplayed()
    }

    @Test
    fun `without sub-accounts and locations there is no filter row`() {
        filterRow(listOf(me), current = "")
        compose.onNodeWithText("All accounts").assertDoesNotExist()
        compose.onNodeWithText("All locations").assertDoesNotExist()
    }

    @Test
    fun `the location filter names each place with its count`() {
        filterRow(listOf(me), current = "", locations = listOf(LocationView("Keller", sets = 2, parts = 3)), place = "Estrich")
        compose.onNodeWithText("All locations").performClick()
        compose.onNodeWithText("Keller  (5)").performClick()
        assertEquals(listOf("place:Keller"), chosen)
    }

    @Test
    fun `choosing the current location again sends nothing`() {
        filterRow(listOf(me), current = "", locations = listOf(LocationView("Keller", sets = 1)), place = "Keller")
        compose.onNodeWithText("Keller").performClick()
        compose.onNodeWithText("Keller  (1)").performClick()
        compose.onNodeWithText("Keller").performClick()
        compose.onNodeWithText("All locations").performClick()
        assertEquals(listOf("place:"), chosen)
    }

    @Test
    fun `the owner picker enters for the chosen account`() {
        compose.setContent {
            BrickInventoryManagerTheme { OwnerPicker(listOf(me, lea), selected = null, onSelect = { chosen += "owner:$it" }) }
        }
        compose.onNodeWithText("For account: ich").performClick()
        compose.onNodeWithText("(me)").assertIsDisplayed()
        compose.onNodeWithText("lea").performClick()
        assertEquals(listOf("owner:7"), chosen)
    }

    @Test
    fun `a single account has nothing to choose`() {
        compose.setContent {
            BrickInventoryManagerTheme { OwnerPicker(listOf(me), selected = 1, onSelect = { chosen += "owner:$it" }) }
        }
        compose.onNodeWithText("For account: ich").assertDoesNotExist()
    }

    @Test
    fun `owner badges name every owner of a tile`() {
        val owners = listOf(AccountView(id = 1, username = "ich"), AccountView(id = 7, username = "lea"))
        compose.setContent { BrickInventoryManagerTheme { OwnerBadges(owners) } }
        compose.onNodeWithText("ich").assertIsDisplayed()
        compose.onNodeWithText("lea").assertIsDisplayed()
    }
}
