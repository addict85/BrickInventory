package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.HiltTestActivity
import ch.brickinventoryapp.app.testing.RegisterHiltTestActivity
import ch.brickinventoryapp.app.testing.TestApp
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.ResolvedSet
import ch.brickinventoryapp.parts.ui.viewmodel.PartListViewModel
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * From a set's detail to its build list and back, on the whole app ([TestApp]) like a user: every row starts complete,
 * a reduced one is saved by leaving, and the detail below, the same one, shows the new count. A list composed by hand
 * on the page itself is still there afterwards.
 *
 * Counter-checks (measured 26.12.2026: A; the others not):
 *   A  the ON_PAUSE effect struck from SetBuildListRoute → red “another app in front saves …” (going back saves anyway:
 *      the ViewModel sends what waits when it ends)
 *   B  openBuildList() navigating without the set → red “the link opens …” (the empty page instead of the rows)
 *   C  partListsTarget() without the branch for a set → red there too
 *   D  SetBuildListViewModel replaced by PartListViewModel's list → red “a list composed by hand …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class BuildListFromSetTest {

    private val compose = createAndroidComposeRule<HiltTestActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(RegisterHiltTestActivity()).around(compose)

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val app = TestApp(partLists = { nr -> ResolvedSet("Name of $nr", parts) })
    private val paths = app.world.paths
    private val missing = "/api/v2/sets/$SET/missing-parts"

    @After fun tearDown() = app.close()

    private fun idle() {
        driveUntil("idle", { paths.requests.size }) { true }
        compose.waitForIdle()
    }

    private fun text(id: Int, vararg args: Any) = ctx.getString(id, *args)
    private fun missingText(n: Int) = ctx.resources.getQuantityString(R.plurals.parts_missing, n, "$n")
    private fun shows(text: String) = compose.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun tap(label: String) {
        compose.onAllNodes((hasText(label) or hasContentDescription(label)) and hasClickAction()).onFirst().performClick()
        idle()
    }

    private fun openDetail() {
        paths.responses["/api/v2/sets/exists/$SET"] = """{"success":true,"exists":true,"set_number":"$SET"}"""
        paths.responses[missing] = """{"success":true,"set_number":"$SET","owned":true,"missing_total":0,"parts":[],"minifigs":[]}"""
        app.show(compose)
        idle()
        val entry = app.viewModels.created.filterIsInstance<EntryViewModel>().first()
        compose.runOnUiThread { entry.useScannedSetNumber(SET) }
        idle()
    }

    private fun openList() {
        val link = hasText(text(R.string.detail_show_contents))
        // On the tablet the gallery stands beside; only the detail's column holds the link.
        val columns = compose.onAllNodes(hasScrollToNodeAction())
        for (i in 0 until columns.fetchSemanticsNodes().size) if (runCatching { columns[i].performScrollToNode(link) }.isSuccess) break
        compose.onNode(link and hasClickAction()).performClick()
        idle()
    }

    private fun field(part: String) = compose.onNode(hasSetTextAction() and hasContentDescription(part, substring = true))
    private fun present(part: String) =
        field(part).fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        idle()
    }

    private fun roundTrip() {
        openDetail()
        assertTrue("a complete set names nothing missing", !shows(missingText(3)))
        openList()
        assertTrue("the link opens the list of this set", shows("Name of $SET"))
        assertEquals("every row starts complete", listOf("6", "4"), listOf(present("3001"), present("3020")))
        compose.onNode(hasText(text(R.string.partslist_bl_xml)) and hasClickAction()).assertIsDisplayed()

        tap(text(R.string.partslist_have_fewer, "3001 Brick 2 x 4"))
        field("3020").performTextReplacement("2")
        compose.waitForIdle()
        assertTrue("the count follows at once", shows(missingText(3)))
        val spoken = compose.onNode(
            SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, text(R.string.partslist_have_state, "2", "4"))
        )
        spoken.assertExists()

        // What the server counts once it has the list.
        paths.responses["/api/v2/sets/$SET"] =
            """{"success":true,"quantity":1,"set":{"set_number":"$SET","name":"Millennium Falcon","quantity":1,"missing_parts":3}}"""
        val before = paths.requestsTo("PUT $missing").size
        back()
        assertEquals("leaving saves without waiting for the pause", before + 1, paths.requestsTo("PUT $missing").size)
        assertTrue(paths.bodyBytes.last { "3020" in it }.contains("\"quantity\":2"))
        assertTrue("back on the detail", shows(text(R.string.detail_section_details)))
        assertTrue("the detail shows the count", shows(missingText(3)))
    }

    @Test
    fun `back leads to the same detail, which shows the new count`() {
        roundTrip()
        back()
        assertTrue("one detail, not a second one on top", !shows(text(R.string.detail_section_details)))
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-xhdpi")
    fun `on the tablet back leads to the gallery with the detail beside it`() {
        roundTrip()
        assertTrue("the gallery beside it", shows(text(R.string.gallery_search_placeholder)))
    }

    @Test
    fun `another app in front saves without waiting for the pause`() {
        openDetail()
        openList()
        field("3020").performTextReplacement("1")
        compose.waitForIdle()
        val before = paths.requestsTo("PUT $missing").size
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        idle()
        assertEquals("the page is covered, the process may end", before + 1, paths.requestsTo("PUT $missing").size)
        assertTrue(paths.bodyBytes.last { "3020" in it }.contains("\"quantity\":3"))
    }

    @Test
    fun `a list composed by hand waits while a set's list is open`() {
        openDetail()
        back()
        tap(text(R.string.nav_more))
        tap(text(R.string.nav_partslist))
        compose.onNode(hasSetTextAction() and hasText(text(R.string.gallery_set_number))).performTextInput("21318")
        tap(text(R.string.partslist_generate))
        assertTrue("the list by hand", shows("Name of 21318-1"))

        tap(text(R.string.nav_collection))
        compose.onAllNodes(hasText("Millennium Falcon", substring = true)).onFirst().performClick()
        idle()
        openList()
        assertTrue(shows("Name of $SET") && !shows("Name of 21318-1"))
        back()
        back()
        tap(text(R.string.nav_more))
        if (!shows(text(R.string.partslist_generate))) tap(text(R.string.nav_partslist))
        assertTrue("the list by hand is still there", shows("Name of 21318-1") && !shows("Name of $SET"))
        assertEquals("one ViewModel kept it", 1, app.viewModels.created.filterIsInstance<PartListViewModel>().size)
    }

    private companion object {
        const val SET = "75192-1"
        val parts = listOf(
            PlPart("3001", partName = "Brick 2 x 4", colorName = "Red", colorHex = "C91A09", colorId = 4, quantity = 6, imageUrl = null),
            PlPart("3020", partName = "Plate 2 x 4", colorName = "White", colorHex = "FFFFFF", colorId = 15, quantity = 4, imageUrl = null),
        )
    }
}
