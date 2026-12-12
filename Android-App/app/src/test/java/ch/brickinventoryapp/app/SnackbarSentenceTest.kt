package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.HiltTestActivity
import ch.brickinventoryapp.app.testing.RegisterHiltTestActivity
import ch.brickinventoryapp.app.testing.TestApp
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.driveUntil
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A message from a ViewModel reaches the snackbar as one sentence: the app forms it outside the composition,
 * nested messages included (a reason inside „Nicht übernommen: …“, a count with its plural). Run on [TestApp].
 *
 * Counter-check (seen red): asSet() passes a nested Message on unformed (`w` instead of `w.asSet(…)`)
 *   → red “the snackbar shows the whole sentence” (the text held „Resource(id=…)“).
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class SnackbarSentenceTest {

    private val compose = createAndroidComposeRule<HiltTestActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(RegisterHiltTestActivity()).around(compose)

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val app = TestApp()

    @After fun tearDown() = app.close()

    @Test
    fun `the snackbar shows the whole sentence, nested messages formed`() {
        app.show(compose)
        driveUntil("gallery", { app.world.paths.requests.size }) { true }
        val reason = Message.Resource(R.string.offline_discarded_without_reason)
        val count = Message.Quantity(R.plurals.offline_outbox, 2)
        compose.runOnUiThread { app.world.t.messages.show(Message.Resource(R.string.offline_discarded, listOf(reason, count))) }
        val expected = ctx.getString(
            R.string.offline_discarded,
            ctx.getString(R.string.offline_discarded_without_reason),
            ctx.resources.getQuantityString(R.plurals.offline_outbox, 2, 2),
        )
        driveUntil("snackbar", { app.world.paths.requests.size }) {
            compose.onAllNodesWithText(expected).fetchSemanticsNodes().isNotEmpty()
        }
        assertTrue("the snackbar shows the whole sentence", compose.onAllNodesWithText(expected).fetchSemanticsNodes().isNotEmpty())
    }
}
