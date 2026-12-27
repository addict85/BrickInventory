package ch.brickinventoryapp.uishell.auth

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.auth.StrictMode
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The one-time offer of the strict lock: it stands while offered, yes asks to switch on, no only answers.
 *
 * Counter-checks (not measured):
 *   A  StrictModeOffer without the `if (!offered) return` → red „no offer, no dialog“
 *   B  the confirm button calling answerOffer(false) → red „yes switches on …“ (answers [false])
 *   C  the dismiss button calling answerOffer(true) → red „no keeps the mode off …“ (answers [true])
 */
@RunWith(RobolectricTestRunner::class)
class StrictModeOfferTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int) = compose.activity.getString(id)

    private class OfferingMode(offer: Boolean) : StrictMode {
        override val enabled = MutableStateFlow(false)
        override val offered = MutableStateFlow(offer)
        val answers = mutableListOf<Boolean>()
        override fun request(on: Boolean) {
            enabled.value = on
        }
        override fun answerOffer(turnOn: Boolean) {
            answers += turnOn
            offered.value = false
            if (turnOn) request(true)
        }
    }

    private fun show(mode: OfferingMode) = compose.setContent {
        CompositionLocalProvider(LocalStrictMode provides mode) { StrictModeOffer() }
    }

    @Test
    fun `no offer, no dialog`() {
        show(OfferingMode(offer = false))
        compose.onNodeWithText(text(R.string.app_lock_strict_offer_title)).assertDoesNotExist()
    }

    @Test
    fun `yes switches on and the offer goes, no only answers`() {
        val yes = OfferingMode(offer = true)
        show(yes)
        compose.onNodeWithText(text(R.string.app_lock_strict_offer_title)).assertExists()
        compose.onNodeWithText(text(R.string.app_lock_strict_offer_yes)).performClick()
        compose.waitForIdle()
        assertEquals(listOf(true), yes.answers)
        assertEquals(true, yes.enabled.value)
        compose.onNodeWithText(text(R.string.app_lock_strict_offer_title)).assertDoesNotExist()
    }

    @Test
    fun `no keeps the mode off and the offer goes`() {
        val no = OfferingMode(offer = true)
        show(no)
        compose.onNodeWithText(text(R.string.app_lock_strict_offer_no)).performClick()
        compose.waitForIdle()
        assertEquals(listOf(false), no.answers)
        assertEquals(false, no.enabled.value)
        compose.onNodeWithText(text(R.string.app_lock_strict_offer_title)).assertDoesNotExist()
    }
}
