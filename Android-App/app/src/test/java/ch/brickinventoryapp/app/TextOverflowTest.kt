package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * No text on a main page is cut off: at 200 % font on the largest display size (320 dp across), right to left
 * (Arabic layout) and in the pseudo-locales en-XA (longer, accented) and ar-XB (mirrored). A text counts as cut when
 * its layout overflows without an ellipsis, or when the window clips it sideways outside a horizontal scroller.
 * An ellipsis is no cut: the full text stays in the semantics, TalkBack reads it whole. Each page is also
 * photographed per variant (src/test/screenshots/overflow), so a layout that merely moved shows in the review.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the tab label's maxLines/ellipsis removed in TabBar → red “more … cut” at font200-large-display
 *   B  isPseudoLocalesEnabled removed from the debug build → red “en-XA is not pseudo-localized”
 *   C  a fixed width(120.dp) on the gallery's sum label → red “gallery … cut” at en-XA
 *   D  the ar qualifier dropped from the rtl variant → red “layout runs right to left”
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   E  SectionTitle limited to one line without ellipsis → red “more (font200-large-display): cut text”
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextOverflowTest(private val variant: Variant) {

    /** A window and a font: [qualifiers] as Robolectric takes them, [font] the system font scale. */
    data class Variant(val name: String, val qualifiers: String, val font: Float, val rtl: Boolean, val language: String) {
        override fun toString() = name
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun variants(): List<Array<Any>> = listOf(
            Variant("font200-large-display", "de-rCH-w320dp-h693dp-port-xxxhdpi", 2f, false, "de-CH"),
            Variant("rtl", "ar-w411dp-h891dp-port-xxhdpi", 1f, true, "ar"),
            Variant("en-XA", "en-rXA-w411dp-h891dp-port-xxhdpi", 1f, false, "en-XA"),
            Variant("ar-XB", "ar-rXB-w411dp-h891dp-port-xxhdpi", 1f, true, "ar-XB"),
        ).map { arrayOf<Any>(it) }
    }

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = Examples.World(ContextTexts(ctx))
    private val screens = MainScreens(world, ctx)
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    private fun check(name: String) {
        RuntimeEnvironment.setQualifiers(variant.qualifiers)
        if (variant.font != 1f) RuntimeEnvironment.setFontScale(variant.font)
        Locale.setDefault(Locale.forLanguageTag(variant.language))
        val screen = screens[name]
        driveUntil(name, requests = { world.paths.requests.size }, ready = screen.ready)
        var direction: LayoutDirection? = null
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                val d = LocalDensity.current
                direction = LocalLayoutDirection.current
                CompositionLocalProvider(LocalDensity provides Density(d.density, variant.font)) {
                    Surface(color = MaterialTheme.colorScheme.background) { screen.content() }
                }
            }
        }
        driveUntil("$name (shown)", requests = { world.paths.requests.size }, ready = screen.ready)
        compose.waitForIdle()
        assertEquals("layout runs right to left", if (variant.rtl) LayoutDirection.Rtl else LayoutDirection.Ltr, direction)
        compose.onRoot().captureRoboImage("src/test/screenshots/overflow/${name}_${variant.name}.png")
        val cut = cutTexts()
        assertTrue("$name (${variant.name}): cut text $cut", cut.isEmpty())
    }

    private fun layout(node: SemanticsNode): TextLayoutResult? {
        val outcome = mutableListOf<TextLayoutResult>()
        node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(outcome)
        return outcome.firstOrNull()
    }

    /**
     * Lines cut off (more than maxLines, or too low) or drawn wider than the text got. Not didOverflowWidth: the
     * paragraph is laid out across the whole width it may take, so a short label in a narrower node counted as cut.
     */
    private fun overflows(t: TextLayoutResult): Boolean =
        t.didOverflowHeight ||
            (0 until t.lineCount).any { t.getLineRight(it) - t.getLineLeft(it) > t.size.width + 1 }

    private fun inHorizontalScroller(node: SemanticsNode): Boolean {
        var n: SemanticsNode? = node.parent
        while (n != null) {
            if (n.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange) != null) return true
            n = n.parent
        }
        return false
    }

    private fun cutTexts(): List<String> {
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        return compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true)
            .fetchSemanticsNodes().mapNotNull { node ->
                val t = layout(node) ?: return@mapNotNull null
                val text = t.layoutInput.text.text
                if (text.isBlank()) return@mapNotNull null
                val ellipsis = (0 until t.lineCount).any { t.isLineEllipsized(it) }
                val bounds = node.boundsInRoot
                val sideways = !inHorizontalScroller(node) && bounds.width > 0 &&
                    (bounds.width < node.size.width - 1 || bounds.left < root.left - 1 || bounds.right > root.right + 1)
                when {
                    overflows(t) && !ellipsis -> "„${text.take(30)}“ overflows"
                    sideways -> "„${text.take(30)}“ clipped by the window"
                    else -> null
                }
            }
    }

    private fun pseudoLocalized() {
        if (!variant.name.startsWith("en-XA")) return
        RuntimeEnvironment.setQualifiers(variant.qualifiers)
        val more = ctx.getString(R.string.nav_more)
        assertNotEquals("en-XA is not pseudo-localized (isPseudoLocalesEnabled in the debug build)", "More", more)
    }

    @Test
    fun gallery() {
        pseudoLocalized()
        check("gallery")
    }

    @Test fun setDetail() = check("set-detail")

    @Test fun parts() = check("parts")

    @Test fun figures() = check("figures")

    @Test fun finances() = check("finances")

    @Test fun wanted() = check("wanted")

    @Test fun catalog() = check("catalog")

    @Test fun more() = check("more")

    @Test fun settings() = check("settings")
}
