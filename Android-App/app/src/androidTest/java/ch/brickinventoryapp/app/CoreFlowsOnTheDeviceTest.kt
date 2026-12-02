package ch.brickinventoryapp.app

import androidx.activity.ComponentActivity
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import ch.brickinventoryapp.app.nav.Tab
import ch.brickinventoryapp.collection.ui.screens.AddSetDialog
import ch.brickinventoryapp.login.ui.screens.LoginActions
import ch.brickinventoryapp.login.ui.screens.LoginScreen
import ch.brickinventoryapp.login.ui.screens.LoginScreenState
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LocalAddressRules
import ch.brickinventoryapp.ui.components.LocalOpenChanges
import ch.brickinventoryapp.ui.components.OfflineHint
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The core screens on a real Android: sign-in, adding a set, the offline banner and the bottom bar.
 * Robolectric draws them too (FlowTest); here real text measuring, the input stack and the
 * dialog windows of the device run, and the bar lays out at a real phone width.
 *
 * Counter-checks (no emulator here; each test copied to src/test under Robolectric and measured
 * 30.11.2026, each on its own):
 *   A  in LoginFields the sign-in button passes (password, username) → red “sign-in passes …”
 *   B  AddSetDialog sends a fixed quantity of 1 → red “adding a set takes …” (1 instead of 3)
 *   C  in OfflineHint `if (open > 0)` → `if (open > 99)` → red “the offline banner names …”
 *   D  in TabBar `val labeled = sentence.all || …` → `val labeled = i == sentence.chosen`
 *      → red “every tab is labelled …” (only the chosen one has text)
 */
@RunWith(AndroidJUnit4::class)
class CoreFlowsOnTheDeviceTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity

    private fun show(content: @Composable () -> Unit) = compose.setContent {
        CompositionLocalProvider(LocalAddressRules provides NetworkAddressRules) {
            BrickInventoryManagerTheme { Surface { content() } }
        }
    }

    @Test
    fun signInPassesNameAndPassword() {
        var sent: Triple<String, String, String?>? = null
        show {
            LoginScreen(
                LoginScreenState(serverUrl = "https://brick.example.org", registrationOpen = false),
                object : LoginActions {
                    override fun login(username: String, password: String, code: String?) {
                        sent = Triple(username, password, code)
                    }
                },
            )
        }
        compose.onNodeWithText(ctx.getString(R.string.login_username_or_email)).performTextInput("brickfan")
        compose.onNodeWithText(ctx.getString(R.string.login_password)).performTextInput("secret-1")
        compose.onNode(hasText(ctx.getString(R.string.login_button)) and hasClickAction())
            .performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(Triple("brickfan", "secret-1", null), sent)
    }

    @Test
    fun addingASetTakesNumberAndQuantity() {
        var recorded: Pair<String, Int>? = null
        show { AddSetDialog(onDismiss = {}, onAdd = { recorded = it.setNumber to it.quantity }) }
        compose.onNodeWithText(ctx.getString(R.string.gallery_set_number)).performTextInput("75192")
        val more = compose.onNodeWithContentDescription(ctx.getString(R.string.cd_qty_increase))
        more.performClick()
        more.performClick()
        compose.onNode(hasText(ctx.getString(R.string.gallery_add)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals("75192" to 3, recorded)
    }

    @Test
    fun theOfflineBannerNamesItsTimeAndTheWaitingChanges() {
        var again = 0
        show {
            CompositionLocalProvider(LocalOpenChanges provides 2) {
                OfflineHint(state = STATE_MS, onAgain = { again++ })
            }
        }
        val prefix = ctx.getString(R.string.offline_state, MARK).substringBefore(MARK)
        compose.onNode(hasText(prefix, substring = true), useUnmergedTree = true).assertIsDisplayed()
        val waiting = ctx.resources.getQuantityString(R.plurals.offline_wait, 2, 2)
        compose.onNodeWithText(waiting, useUnmergedTree = true).assertIsDisplayed()
        compose.onNode(hasText(ctx.getString(R.string.common_retry)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals("the banner fetches again", 1, again)
    }

    @Test
    fun everyTabIsLabelledAndATapSwitchesIt() {
        val labels = listOf(R.string.nav_collection, R.string.nav_catalog, R.string.nav_finance, R.string.nav_more)
            .map { ctx.getString(it) }
        var current by mutableStateOf<Any>(labels.first())
        show {
            TabBar(
                targets = labels.map { Tab(it, { Icon(Icons.Default.Home, contentDescription = null) }, it) },
                chosen = { it == current },
                onChoice = { current = it },
            )
        }
        for (label in labels) compose.onNodeWithText(label, useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText(labels.first()).assertIsSelected()
        compose.onNodeWithText(labels[2]).performClick()
        compose.waitForIdle()
        assertEquals(labels[2], current)
        compose.onNodeWithText(labels[2]).assertIsSelected()
        compose.onNodeWithText(labels.first()).assertIsNotSelected()
    }

    private companion object {
        /** 1 November 2026, 10:00 UTC: the banner's time comes from the store. */
        const val STATE_MS = 1_793_527_200_000L
        const val MARK = "\u0000"
    }
}
