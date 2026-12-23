package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.onRoot
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.Locale

/**
 * The order in which TalkBack walks each main page, as a snapshot of the semantics tree: one line per stop
 * (role, heading, name, state) in traversal order. A change in order or naming shows as a diff of
 * src/test/talkback/<page>.txt in the review; a missing reference is written and the test fails once, so a new
 * page is looked at before it counts.
 *
 * Besides the snapshot: no two neighbouring stops say the same (a double stop reads as a stutter).
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  heading() removed from SectionCard titles → red snapshot diff (“heading” gone) on finances and set-detail
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the set detail's hero image moved after the details (SetDetailColumns) → red “set-detail” (snapshot diff)
 *   C  the sort uses only the tree order, not top/left → red on every page with side-by-side tiles
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class TalkBackOrderTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = Examples.World(ContextTexts(ctx))
    private val screens = MainScreens(world, ctx)
    private val before = Locale.getDefault()

    init { Locale.setDefault(Locale.forLanguageTag("de-CH")) }

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    private fun check(name: String) {
        val screen = screens[name]
        driveUntil(name, requests = { world.paths.requests.size }, ready = screen.ready)
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                Surface(color = MaterialTheme.colorScheme.background) { screen.content() }
            }
        }
        driveUntil("$name (shown)", requests = { world.paths.requests.size }, ready = screen.ready)
        compose.waitForIdle()
        val stops = mutableListOf<String>()
        walk(compose.onRoot().fetchSemanticsNode(), stops)
        assertTrue("$name: TalkBack finds nothing", stops.isNotEmpty())
        val stutter = stops.zipWithNext().filter { (a, b) -> a == b }.map { it.first }
        assertTrue("$name: the same stop twice in a row: $stutter", stutter.isEmpty())

        val reference = File("src/test/talkback/$name.txt")
        val actual = stops.joinToString("\n", postfix = "\n")
        if (!reference.isFile) {
            reference.parentFile?.mkdirs()
            reference.writeText(actual)
            throw AssertionError("$name: reference recorded in ${reference.path}; review it and run again")
        }
        assertEquals("$name: TalkBack order changed (src/test/talkback/$name.txt)", reference.readText(), actual)
    }

    /**
     * Depth first like TalkBack: a node that speaks (text, description, action) is one stop and its merged
     * children belong to it; siblings go top to bottom, then from the reading start, unless an index says otherwise.
     */
    private fun walk(node: SemanticsNode, into: MutableList<String>) {
        stop(node)?.let { into += it }
        val children = node.children.sortedWith(
            compareBy<SemanticsNode> { it.config.getOrNull(SemanticsProperties.TraversalIndex) ?: 0f }
                .thenBy { it.boundsInRoot.top.toInt() }
                .thenBy { it.boundsInRoot.left.toInt() },
        )
        children.forEach { walk(it, into) }
    }

    private fun stop(n: SemanticsNode): String? {
        val c = n.config
        if (c.getOrNull(SemanticsProperties.HideFromAccessibility) != null) return null
        val words = (
            c.getOrNull(SemanticsProperties.ContentDescription).orEmpty() +
                c.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } +
                listOfNotNull(c.getOrNull(SemanticsProperties.EditableText)?.text)
            ).filter { it.isNotBlank() }
        val acts = c.getOrNull(SemanticsActions.OnClick) != null
        if (words.isEmpty() && !acts) return null
        val tags = listOfNotNull(
            c.getOrNull(SemanticsProperties.Role)?.toString(),
            "heading".takeIf { c.getOrNull(SemanticsProperties.Heading) != null },
            c.getOrNull(SemanticsProperties.Selected)?.let { if (it) "selected" else null },
            c.getOrNull(SemanticsProperties.ToggleableState)?.toString(),
            c.getOrNull(SemanticsActions.OnClick)?.label?.let { "action: $it" },
        )
        return (tags + words.joinToString(" · ")).joinToString(" | ")
    }

    @Test fun gallery() = check("gallery")

    @Test fun setDetail() = check("set-detail")

    @Test fun parts() = check("parts")

    @Test fun figures() = check("figures")

    @Test fun finances() = check("finances")

    @Test fun wanted() = check("wanted")

    @Test fun catalog() = check("catalog")

    @Test fun more() = check("more")

    @Test fun settings() = check("settings")
}
