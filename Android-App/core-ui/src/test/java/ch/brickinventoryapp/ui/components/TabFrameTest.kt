package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import ch.brickinventoryapp.ui.NavigationMode
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The frame of every tab destination: on the phone a bottom bar, on wide windows a side rail; both report the
 * tapped destination and mark the chosen one. A low window at large font keeps only the chosen label in the rail,
 * the others stay reachable by their name. Without destinations (a share without tabs yet) only the content shows.
 *
 * Counter-checks:
 *   A  TabFrame always choosing the bottom bar → red „a wide window puts the destinations in a side rail …“
 *   B  TabSidebar keeping every label in a low window → red „a low window at large font keeps only the chosen label …“
 *   C  TabItem reporting the chosen destination instead of its own → red „the bottom bar reports the tapped destination …“
 */
@RunWith(RobolectricTestRunner::class)
class TabFrameTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val names = listOf("Sammlung", "Finanzen", "Katalog", "Wunschliste", "Mehr")
    private val tapped = mutableListOf<String>()

    private fun tabs() = names.map { name -> Tab(name, { Icon(Icons.Default.Home, null) }, name) }

    @OptIn(ExperimentalMaterial3Api::class)
    private fun show(mode: NavigationMode, targets: List<Tab>? = tabs(), fontScale: Float = 1f) {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                BrickInventoryManagerTheme {
                    var chosen by remember { mutableStateOf<Any>("Sammlung") }
                    TabFrame(mode, targets, chosen = { it == chosen }, onChoice = {
                        tapped += it as String
                        chosen = it
                    }) {
                        Scaffold(topBar = { TabTopBar("Inhalt", null) }) { Text("Seite", Modifier.padding(it)) }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun label(name: String) = compose.onNode(hasText(name), useUnmergedTree = true)

    @Test
    @Config(qualifiers = "de-rCH-w411dp-h891dp-port")
    fun `the bottom bar reports the tapped destination and marks it`() {
        show(NavigationMode.BAR_BOTTOM)
        names.forEach { label(it).assertExists() }
        compose.onNode(hasText("Inhalt") and isHeading()).assertExists()
        compose.onNode(hasText("Katalog")).performClick()
        compose.waitForIdle()
        assertEquals(listOf("Katalog"), tapped)
        compose.onNode(hasText("Katalog")).assertIsSelected()
    }

    @Test
    @Config(qualifiers = "de-rCH-w1280dp-h800dp-land")
    fun `a wide window puts the destinations in a side rail, each with its label`() {
        show(NavigationMode.SIDEBAR)
        names.forEach { label(it).assertExists() }
        val rail = compose.onNode(hasText("Mehr"), useUnmergedTree = true).fetchSemanticsNode().positionInRoot
        val page = compose.onNode(hasText("Seite")).fetchSemanticsNode().positionInRoot
        assertTrue("the rail stands left of the page: $rail / $page", rail.x < page.x)
        compose.onNode(hasText("Wunschliste")).performClick()
        compose.waitForIdle()
        assertEquals(listOf("Wunschliste"), tapped)
        compose.onNode(hasText("Wunschliste")).assertIsSelected()
    }

    @Test
    @Config(qualifiers = "de-rCH-w800dp-h360dp-land")
    fun `a low window at large font keeps only the chosen label, the others by name`() {
        show(NavigationMode.SIDEBAR, fontScale = 2f)
        label("Sammlung").assertExists()
        for (other in names - "Sammlung") {
            label(other).assertDoesNotExist()
            compose.onNode(hasContentDescription(other)).assertExists()
        }
        compose.onNode(hasContentDescription("Finanzen")).performClick()
        compose.waitForIdle()
        assertEquals(listOf("Finanzen"), tapped)
        assertTrue(
            "the tapped one is chosen",
            compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true)).fetchSemanticsNodes().isNotEmpty(),
        )
    }

    @Test
    @Config(qualifiers = "de-rCH-w411dp-h891dp-port")
    fun `without destinations only the content shows`() {
        show(NavigationMode.BAR_BOTTOM, targets = null)
        compose.onNode(hasText("Seite")).assertExists()
        names.forEach { label(it).assertDoesNotExist() }
    }
}
