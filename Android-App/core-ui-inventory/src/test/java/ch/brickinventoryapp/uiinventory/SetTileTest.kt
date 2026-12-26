package ch.brickinventoryapp.uiinventory

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtPercent
import ch.brickinventoryapp.uiinventory.gallery.SetCard
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * The gallery's set tile: at 200 % font neither the amount nor the percentage wraps,
 * and tiles of a row are equally high, however long their name is; a short name
 * therefore leaves no blank line underneath it.
 *
 * Counter-checks (measured red as patches in CI — Robolectric):
 *   large-font-tile-row       percentage next to the amount in a Row again → red “tile …”
 *   tile-height-by-content        the missing name line without compensation → red “tiles of a row …”
 *   tile-padding-only-when-needed compensation only when a line is missing, then costs one column gap
 *                                   more → red “tiles of a row …” (1 dp)
 *   tile-name-two-fixed-lines   minLines = 2 on the name again → red “a short name …”
 * Counter-checks (measured red here):
 *   A  number and word joined without a space → red “the number of parts stands apart …”
 *   ConditionBadges(…, exceptionOnly = false) on the tile → red “TalkBack reads the tile as one entry …”
 *   (a visible „Neuware“); the condition's contentDescription dropped → red the same check (not read out).
 *   Measured 02.12.2026: the waiting badge left out of TileImage → red "a set that waits …" (tile);
 *   left out of the row's FlowRow → red there (row); its announcement dropped → red there.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class SetTileTest {

    @get:Rule
    val compose = createComposeRule()

    private val before = Locale.getDefault()
    private val ctx: Context = ApplicationProvider.getApplicationContext()

    init { Locale.setDefault(Locale.forLanguageTag("de-CH")) }

    @After
    fun tearDown() = Locale.setDefault(before)

    private fun show(font: Float = 1f, content: @Composable () -> Unit) {
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                val d = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(d.density, font)) {
                    Surface(color = MaterialTheme.colorScheme.background) { content() }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun rows(node: SemanticsNodeInteraction): Int {
        val outcome = mutableListOf<TextLayoutResult>()
        node.fetchSemanticsNode().config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(outcome)
        return outcome.single().lineCount
    }

    @Test
    fun `the number of parts stands apart from its word, one part in the singular`() {
        val images = coil3.ImageLoader.Builder(ctx).build()
        show {
            androidx.compose.foundation.layout.Column {
                for (pieces in listOf(4514, 1)) SetCard(
                    SetView(setNumber = "$pieces-1", name = "Set $pieces", pieces = pieces),
                    serverUrl = "",
                    imageLoader = images,
                    onClick = {},
                )
            }
        }
        compose.onNodeWithText("4'514 Teile", useUnmergedTree = true).fetchSemanticsNode()
        compose.onNodeWithText("1 Teil", useUnmergedTree = true).fetchSemanticsNode()
    }

    @Test
    fun `tile at 200 percent wraps neither amount nor percent`() {
        val images = coil3.ImageLoader.Builder(ctx).build()
        show(font = 2f) {
            Box(Modifier.width(188.dp)) {
                SetCard(
                    SetView(setNumber = "75192-1", name = "Millennium Falcon", theme = "Star Wars"),
                    serverUrl = "",
                    imageLoader = images,
                    onClick = {},
                    price = TilePrice(Money.from(812.5), 16.1),
                    currency = CurrencyCode.CHF
                )
            }
        }
        assertEquals("percent", 1, rows(compose.onNodeWithText(fmtPercent(16.1), useUnmergedTree = true)))
        assertEquals("amount", 1, rows(compose.onNodeWithText(fmtMoney(812.5, CurrencyCode.CHF), useUnmergedTree = true)))
    }

    @Test
    fun `tiles of a row are equally high`() {
        val images = coil3.ImageLoader.Builder(ctx).build()
        val full = SetView(
            setNumber = "10294-1",
            name = "Titanic mit sehr langem Namen über zwei Zeilen",
            theme = "Icons",
            pieces = 9090,
            condition = Condition.NEW
        )
        val sparse = SetView(setNumber = "1-1", name = "Box")
        show {
            Row(Modifier.width(380.dp)) {
                Box(Modifier.weight(1f)) {
                    SetCard(full, "", images, {}, price = TilePrice(Money.from(449.95), 12.5), currency = CurrencyCode.CHF)
                }
                Box(Modifier.weight(1f)) { SetCard(sparse, "", images, {}, currency = CurrencyCode.CHF) }
            }
        }
        val a = compose.onNode(hasText("10294-1") and hasClickAction()).fetchSemanticsNode().boundsInRoot
        val b = compose.onNode(hasText("1-1") and hasClickAction()).fetchSemanticsNode().boundsInRoot
        assertEquals("tiles of a row equally high", a.height, b.height, 1f)
    }

    @Test
    fun `a short name leaves no empty line below it`() {
        val images = coil3.ImageLoader.Builder(ctx).build()
        show {
            Box(Modifier.width(188.dp)) {
                SetCard(SetView(setNumber = "1-1", name = "Box"), "", images, {}, currency = CurrencyCode.CHF)
            }
        }
        val node = compose.onNodeWithText("Box", useUnmergedTree = true)
        val outcome = mutableListOf<TextLayoutResult>()
        node.fetchSemanticsNode().config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(outcome)
        val row = outcome.single().let { it.getLineBottom(0) - it.getLineTop(0) }
        val height = node.fetchSemanticsNode().boundsInRoot.height
        assertTrue("the name is $height px high, one line $row px", height < row * 1.5f)
    }

    @Test
    fun `TalkBack reads the tile as one entry, new is only read out, used stays visible`() {
        val images = coil3.ImageLoader.Builder(ctx).build()
        show {
            Row(Modifier.width(380.dp)) {
                Box(Modifier.weight(1f)) {
                    SetCard(
                        SetView(
                            setNumber = "75192-1",
                            name = "Millennium Falcon",
                            theme = "Star Wars",
                            condition = Condition.NEW
                        ),
                        "",
                        images,
                        {},
                        price = TilePrice(Money.from(812.5), 16.1),
                        currency = CurrencyCode.CHF
                    )
                }
                Box(Modifier.weight(1f)) {
                    SetCard(
                        SetView(setNumber = "10497-1", name = "Galaxy Explorer", condition = Condition.USED),
                        "",
                        images,
                        {},
                        currency = CurrencyCode.CHF
                    )
                }
            }
        }
        val tile = compose.onNode(hasText("Millennium Falcon") and hasClickAction()).fetchSemanticsNode()
        val said = (
            tile.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } +
                tile.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
            ).joinToString(", ")
        val new = ctx.getString(R.string.condition_new)
        for (part in listOf("Millennium Falcon", "75192-1", new, fmtMoney(812.5, CurrencyCode.CHF)))
            assertTrue("$part missing in the tile's one announcement: $said", said.contains(part))
        assertEquals(
            "new is visible on the tile",
            0,
            compose.onAllNodesWithText(new, useUnmergedTree = true).fetchSemanticsNodes().size
        )
        val used = ctx.getString(R.string.condition_used)
        assertEquals(
            "used is the exception and stays visible",
            1,
            compose.onAllNodesWithText(used, useUnmergedTree = true).fetchSemanticsNodes().size
        )
    }

    /** Added offline, the set says on the tile and to TalkBack that the server does not know it yet. */
    @Test
    fun `a set that waits for the server says so as tile and as row`() {
        val images = coil3.ImageLoader.Builder(ctx).build()
        show {
            Column(Modifier.width(380.dp)) {
                Box(Modifier.width(200.dp)) {
                    SetCard(
                        SetView(setNumber = "10276-1", quantity = 1),
                        "",
                        images,
                        {},
                        currency = CurrencyCode.CHF,
                        row = false,
                        waiting = true
                    )
                }
                SetCard(
                    SetView(setNumber = "10277-1", quantity = 1),
                    "",
                    images,
                    {},
                    currency = CurrencyCode.CHF,
                    row = true,
                    waiting = true
                )
            }
        }
        assertEquals(
            "tile and row show it",
            2,
            compose.onAllNodesWithText(ctx.getString(R.string.gallery_waiting), useUnmergedTree = true).fetchSemanticsNodes().size
        )
        val tile = compose.onNode(hasText("10276-1") and hasClickAction()).fetchSemanticsNode()
        assertTrue(
            "the tile reads it out",
            tile.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
                .any { ctx.getString(R.string.gallery_waiting_cd) in it }
        )
    }
}
