package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.lifecycle.SavedStateHandle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.nav.AppTarget
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.catalog.ui.CatalogTarget
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.ScanLookup
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.finances.ui.FinanceTarget
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceChartView
import ch.brickinventoryapp.model.domain.PricePointView
import ch.brickinventoryapp.model.domain.PriceSeriesView
import ch.brickinventoryapp.parts.ui.PartsListAndDetailRoute
import ch.brickinventoryapp.parts.ui.screens.PartsRoute
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.uiinventory.ui.ConditionRow
import ch.brickinventoryapp.uiinventory.ui.PriceChart
import ch.brickinventoryapp.uistate.loading
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * Large font and tablet, executed as behavior: navigation destinations stand
 * in one line at 200 %, the gallery's search placeholder is never cut off
 * on the phone.
 *
 * Counter-checks (measured red as patches in CI — Robolectric):
 *   tab-wraps          label again as text without line limit → red “tab bar …”
 *   tab-shrinks-to-7sp  lower bound again fixed 7 sp → red “tab bar never shrinks …”
 *   tab-floor-normal-size  lower bound again the normal size → red “tab label grows …”
 *   tab-own-size     all labelled, each in its own size → red “tab bar breaks …” (test since replaced
 *                    by “on a phone at 200 percent the side bar shows icons …”)
 *   tab-label-slack-wide  8 dp kept free beside each label → red “at normal size every destination …”
 *   search-beside-filter-text    filter button with text already from 360 dp → red “search placeholder …”
 *   history-from-two-points   line already from two points → red “price history …”
 *   parts-detail-as-dialog   parts detail as a dialog on the tablet too → red “tablet shows part …”
 *   parts-detail-close-on-right  close again to the right of the title → red “tablet shows part …”
 *   parts-tile-without-selection  open tile not marked → red “tablet shows part …”
 *   fr-it-long-wanted  the bar back to nav_wanted („Liste de souhaits“) → red “… labelled in French” and
 *                    “… in Italian” (only the selected destination labelled; seen red 13.12.2026)
 * Seen red by hand: the side bar fixed at 80 dp → red “tab bar breaks …” and “tab label grows …”.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class LargeFontAndTabletTest {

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

    private fun layout(node: SemanticsNode): TextLayoutResult {
        val outcome = mutableListOf<TextLayoutResult>()
        val _ = node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(outcome)
        return outcome.single()
    }

    /** The text node with exactly [text] (not a field that carries it as a placeholder). */
    private fun textNode(text: String): SemanticsNode =
        compose.onAllNodes(hasText(text), useUnmergedTree = true).fetchSemanticsNodes()
            .first { n ->
                n.config.getOrNull(SemanticsProperties.EditableText) == null &&
                    n.config.getOrNull(SemanticsActions.GetTextLayoutResult) != null
            }

    private fun wholeOneRow(text: String, where: String) {
        val t = layout(textNode(text))
        assertTrue(
            "$where: “$text” stands in ${t.lineCount} lines, visible up to " +
                "${t.getLineEnd(t.lineCount - 1, visibleEnd = true)}/${text.length}",
            t.lineCount == 1 && !t.isLineEllipsized(0) && t.getLineEnd(0, visibleEnd = true) == text.length
        )
    }

    private val fiveTargets by lazy {
        listOf(
            CollectionTarget.Gallery to R.string.nav_collection,
            FinanceTarget.Finance to R.string.nav_finance,
            CollectionTarget.Wanted to R.string.nav_wanted,
            CatalogTarget.Catalog to R.string.nav_catalog,
            AppTarget.More to R.string.nav_more
        )
            .map { (target, text) -> target to ctx.getString(text) }
    }

    /** The visible labels of the bar; a destination without one carries its name and is tappable. */
    private fun visibleLabels(targets: List<Pair<Any, String>>): List<String> = targets.map { it.second }.filter { text ->
        val visible = compose.onAllNodes(hasText(text), useUnmergedTree = true).fetchSemanticsNodes()
            .any { it.config.getOrNull(SemanticsActions.GetTextLayoutResult) != null }
        if (!visible) {
            compose.onNode(androidx.compose.ui.test.hasContentDescription(text) and androidx.compose.ui.test.hasClickAction())
                .fetchSemanticsNode("„$text“ has neither label nor name")
        }
        visible
    }

    /**
     * Counter-checks (17.12.2026): navigationMode() again SIDEBAR from 150 % font → red here (no bottom bar,
     * four labels missing); navLabelScale() without its ceiling → red “… at most 1.3 times”; without its
     * floor (shrinking to fit at any cost) → red “… never below the normal size”.
     */
    @Test
    fun `on a phone at 200 percent the bottom bar labels every destination in capped size`() {
        val targets = fiveTargets
        var normal = 0f
        show(font = 2f) {
            normal = MaterialTheme.typography.labelMedium.fontSize.value
            val nav = rememberNavController()
            val tab = remember {
                targets.map { (target, text) -> Tab(target, { Icon(Icons.Default.ViewInAr, null) }, text) }
            }
            MainScaffold(
                title = "Titel",
                navController = nav,
                bottomNavItems = tab,
                snackbarHostState = remember { SnackbarHostState() },
                onTabTapped = {},
            ) {
                NavHost(nav, startDestination = FinanceTarget.Finance) { composable<FinanceTarget.Finance> { } }
            }
        }
        val labels = visibleLabels(targets)
        assertEquals("labelled destinations", targets.map { it.second }, labels)
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        labels.forEach { text ->
            val node = textNode(text)
            val t = layout(node)
            assertEquals("“$text” in one line", 1, t.lineCount)
            assertTrue("“$text” stands in the bottom half", node.boundsInRoot.top > root.height / 2)
            val set = t.layoutInput.style.fontSize.value * t.layoutInput.density.fontScale
            assertTrue("“$text” in $set, at most 1.3 times $normal", set <= 1.3f * normal + 0.01f)
            assertTrue("“$text” in $set, never below the normal size $normal", set >= normal - 0.01f)
        }
    }

    /**
     * A phone in landscape at 200 %: the side bar keeps “More” on screen and tappable. Counter-check
     * (17.12.2026): TabSidebar without its height check (always every label at full size) and without
     * the scroll → red “… “Mehr” ends at …”.
     */
    @Test
    fun `in landscape at 200 percent the side bar keeps More on screen and tappable`() {
        RuntimeEnvironment.setQualifiers("de-rCH-w891dp-h411dp-land-xxhdpi")
        val targets = fiveTargets
        val tapped = mutableListOf<Any>()
        show(font = 2f) {
            val nav = rememberNavController()
            val tab = remember {
                targets.map { (target, text) -> Tab(target, { Icon(Icons.Default.ViewInAr, null) }, text) }
            }
            MainScaffold(
                title = "Titel",
                navController = nav,
                bottomNavItems = tab,
                snackbarHostState = remember { SnackbarHostState() },
                onTabTapped = { tapped += it },
            ) {
                NavHost(nav, startDestination = FinanceTarget.Finance) {
                    composable<FinanceTarget.Finance> { }
                    composable<AppTarget.More> { }
                }
            }
        }
        val more = ctx.getString(R.string.nav_more)
        val node = compose.onNode(
            (androidx.compose.ui.test.hasContentDescription(more) or hasText(more)) and androidx.compose.ui.test.hasClickAction()
        )
        val height = compose.onRoot().fetchSemanticsNode().boundsInRoot.height
        val bounds = node.fetchSemanticsNode().boundsInRoot
        assertTrue("“Mehr” ends at ${bounds.bottom} of $height", bounds.top >= 0f && bounds.bottom <= height + 0.5f)
        node.performClick()
        compose.waitForIdle()
        assertEquals("tapped destinations", listOf<Any>(AppTarget.More), tapped)
    }

    /**
     * A phone in landscape at 200 %: Sets | Parts | Minifigures in one row instead of three stacked segments,
     * which with title and search left no set visible. Counter-check (17.12.2026): ViewToggle without the
     * lowAndLarge() branch → red “… stand in one row”.
     */
    @Test
    fun `in landscape at 200 percent the collection switcher takes one row`() {
        RuntimeEnvironment.setQualifiers("de-rCH-w891dp-h411dp-land-xxhdpi")
        show(font = 2f) {
            val nav = rememberNavController()
            val tab = remember {
                fiveTargets.map { (target, text) -> Tab(target, { Icon(Icons.Default.ViewInAr, null) }, text) }
            }
            MainScaffold(
                title = "Titel",
                navController = nav,
                bottomNavItems = tab,
                snackbarHostState = remember { SnackbarHostState() },
                onTabTapped = {},
            ) {
                NavHost(nav, startDestination = CollectionTarget.Gallery) { composable<CollectionTarget.Gallery> { } }
            }
        }
        val tops = listOf(R.string.nav_sets, R.string.nav_parts, R.string.nav_minifigs)
            .map { textNode(ctx.getString(it)).boundsInRoot.top }
        assertTrue("Sets, Teile, Minifiguren stand in one row (tops $tops)", tops.max() - tops.min() < 1f)
    }

    /** The app's own five destinations at normal size: each carries its label, not only the selected one. */
    @Test
    fun `at normal size every destination of the bar is labelled`() = everyLabelled("de-rCH")

    @Test
    fun `at normal size every destination of the bar is labelled in English`() = everyLabelled("en-rGB")

    @Test
    fun `at normal size every destination of the bar is labelled in French`() = everyLabelled("fr-rCH")

    @Test
    fun `at normal size every destination of the bar is labelled in Italian`() = everyLabelled("it-rCH")

    private fun everyLabelled(language: String) {
        RuntimeEnvironment.setQualifiers("$language-w411dp-h891dp-port-xxhdpi")
        val r = ApplicationProvider.getApplicationContext<Context>()
        val targets = listOf(
            CollectionTarget.Gallery to R.string.nav_collection,
            FinanceTarget.Finance to R.string.nav_finance,
            CatalogTarget.Catalog to R.string.nav_catalog,
            CollectionTarget.Wanted to R.string.nav_wanted_short,
            AppTarget.More to R.string.nav_more
        ).map { (target, text) -> target to r.getString(text) }
        show {
            val nav = rememberNavController()
            val tab = remember { targets.map { (target, text) -> Tab(target, { Icon(Icons.Default.ViewInAr, null) }, text) } }
            MainScaffold(
                title = "Titel",
                navController = nav,
                bottomNavItems = tab,
                snackbarHostState = remember { SnackbarHostState() },
                onTabTapped = {},
            ) {
                NavHost(nav, startDestination = CollectionTarget.Gallery) { composable<CollectionTarget.Gallery> { } }
            }
        }
        assertEquals("$language: labelled destinations", targets.map { it.second }, visibleLabels(targets))
        visibleLabels(targets).forEach { wholeOneRow(it, "$language bar") }
    }

    /** At 200 % the labels stand at least one and a half times as large as at 100 %. */
    @Test
    fun `tab label grows at 200 percent at least to one and a half times`() {
        // The tablet: its side bar keeps every label (a phone shows icons only at 200 %).
        RuntimeEnvironment.setQualifiers("de-rCH-w800dp-h1280dp-port-xhdpi")
        val targets = fiveTargets
        var normal = 0f
        show(font = 2f) {
            normal = MaterialTheme.typography.labelMedium.fontSize.value
            val nav = rememberNavController()
            val tab = remember {
                targets.map { (target, text) -> Tab(target, { Icon(Icons.Default.ViewInAr, null) }, text) }
            }
            MainScaffold(
                title = "Titel",
                navController = nav,
                bottomNavItems = tab,
                snackbarHostState = remember { SnackbarHostState() },
                onTabTapped = {},
            ) {
                NavHost(nav, startDestination = CollectionTarget.Wanted) { composable<CollectionTarget.Wanted> { } }
            }
        }
        val visible = visibleLabels(targets)
        assertEquals("labelled destinations", targets.size, visible.size)
        visible.forEach { wholeOneRow(it, "Seitenleiste") }
        val sizes = visible.map { layout(textNode(it)).layoutInput.style.fontSize }.toSet()
        assertTrue("side bar in different sizes: $sizes", sizes.size == 1)
        visible.forEach { text ->
            val t = layout(textNode(text))
            val set = t.layoutInput.style.fontSize.value * t.layoutInput.density.fontScale
            assertTrue("“$text” in $set instead of at least ${1.5f * normal} points", set >= 1.5f * normal - 0.01f)
            // Its drawn line, not the paragraph: in the side bar a shorter label gets the bar's width as
            // paragraph and would count as overflowing although every letter stands inside.
            val drawn = (0 until t.lineCount).maxOf { t.getLineRight(it) - t.getLineLeft(it) }
            assertTrue("“$text” overflows", !t.didOverflowHeight && drawn <= t.size.width + 0.5f)
        }
    }

    /**
     * A label that does not fit even at normal size („Einstellungen“ in a fifth of the width at 130 %) does not
     * become smaller than without magnification: it ends in an ellipsis, and TalkBack still reads the whole name.
     * Counter-check (17.12.2026): navLabelScale() without its floor → red “… instead of at least …”.
     */
    @Test
    fun `tab bar never shrinks below the normal font size`() {
        val targets = listOf(
            CollectionTarget.Gallery to R.string.nav_collection,
            FinanceTarget.Finance to R.string.nav_settings,
            CollectionTarget.Wanted to R.string.nav_wanted,
            CatalogTarget.Catalog to R.string.nav_catalog,
            AppTarget.More to R.string.nav_more
        )
            .map { (target, text) -> target to ctx.getString(text) }
        val font = 1.3f
        var normal = 0f
        show(font = font) {
            normal = MaterialTheme.typography.labelMedium.fontSize.value
            val nav = rememberNavController()
            val tab = remember {
                targets.map { (target, text) -> Tab(target, { Icon(Icons.Default.ViewInAr, null) }, text) }
            }
            MainScaffold(
                title = "Titel",
                navController = nav,
                bottomNavItems = tab,
                snackbarHostState = remember { SnackbarHostState() },
                onTabTapped = {},
            ) {
                NavHost(nav, startDestination = CollectionTarget.Gallery) { composable<CollectionTarget.Gallery> { } }
            }
        }
        val labels = visibleLabels(targets)
        assertEquals("labelled destinations", targets.size, labels.size)
        labels.forEach { text ->
            val style = layout(textNode(text)).layoutInput.style.fontSize.value
            assertTrue("“$text” in ${style * font} instead of at least $normal points", style * font >= normal - 0.01f)
        }
    }

    // Counter-check state-fixed-column: label at every font in the fixed
    // 90 dp column → red „Zustandszeile: „Zustand“ steht in 2 Zeilen“.
    @Test
    fun `state row breaks no word at 200 percent`() {
        show(font = 2f) { ConditionRow(condition = Condition.NEW, onConditionChange = {}) }
        wholeOneRow(ctx.getString(R.string.common_condition), "Zustandszeile")
    }

    @Test
    fun `search placeholder of the gallery is shown in full on the phone`() = suchPlaceholderWhole(1f)

    // Counter-check search-large-beside-buttons: buttons next to the field even at large
    // font → red „Such-Platzhalter 200 %: … sichtbar bis 5/7“.
    @Test
    fun `search placeholder of the gallery is shown in full at 200 percent too`() = suchPlaceholderWhole(2f)

    private fun suchPlaceholderWhole(font: Float) {
        val world = Examples.World(ContextTexts(ApplicationProvider.getApplicationContext()))
        try {
            val vm = world.gallery().also { it.loadSets() }
            val entryVm = world.t.track(
                EntryViewModel(
                    world.t.area(),
                    testSetsRepository(world.t.api),
                    ScanLookup(world.t.setCatalog(), testCatalogRepository(world.t.api)),
                    world.t.wantedList(),
                    object : SetCreator {
                        override fun create(
                            setNumber: String,
                            quantity: Int,
                            purchasePrice: Money?,
                            condition: Condition?,
                            ownerUserId: Int?,
                            storage: String?
                        ) =
                            kotlinx.coroutines.flow.emptyFlow<SetCreateStep>()
                    },
                    SavedStateHandle()
                )
            )
            show(font) {
                GalleryRoute(
                    vm = vm,
                    entryVm = entryVm,
                    imageLoader = coil3.ImageLoader.Builder(ctx).build(),
                    onScanBarcode = {},
                    onSetClick = {}
                )
            }
            driveUntil("gallery", ready = { !(vm.galleryState.value.let { it.sets.isEmpty() || it.fetch.loading }) })
            compose.waitForIdle()
            wholeOneRow(
                ctx.getString(R.string.gallery_search_placeholder),
                if (font == 1f) "Such-Platzhalter" else "Such-Platzhalter 200 %"
            )
        } finally {
            world.close()
        }
    }

    private fun history(points: Int) = PriceChartView(
        values = listOf(
            PriceSeriesView(
                "N",
                (1..points).map { PricePointView("2026-0$it-01", Money.from(700.0 + 10 * it)!!) }
            )
        )
    )

    /** Two points without an axis read like a trend; only from three does a line appear. */
    @Test
    fun `price history shows no line below three points and names low and high`() {
        val points = androidx.compose.runtime.mutableIntStateOf(2)
        show {
            Column {
                PriceChart(history(points.intValue), CurrencyCode("CHF"))
            }
        }
        val toLittle = ctx.getString(R.string.price_chart_too_few)
        assertTrue(
            "price history with two points says why there is no chart",
            compose.onAllNodes(hasText(toLittle)).fetchSemanticsNodes().size == 1
        )
        val deepHigh = ctx.getString(
            R.string.price_chart_low_high,
            fmtMoney(710.0, CurrencyCode("CHF")),
            fmtMoney(720.0, CurrencyCode("CHF"))
        )
        assertTrue(
            "price history names low and high",
            compose.onAllNodes(hasText(deepHigh)).fetchSemanticsNodes().size == 1
        )
        points.intValue = 3
        compose.waitForIdle()
        assertTrue(
            "price history with three points shows the line",
            compose.onAllNodes(hasText(toLittle)).fetchSemanticsNodes().isEmpty()
        )
    }

    /** The world responds in ticks; drive the main looper until [done] holds. */
    private fun wait(name: String, done: () -> Boolean) {
        driveUntil(name, ready = done)
        compose.waitForIdle()
    }

    /** List detail as in the wishlist: the part stands on the right, the list stays on the left. */
    @Test
    fun `tablet shows part and list side by side`() {
        RuntimeEnvironment.setQualifiers("de-rCH-w1280dp-h800dp-land-xhdpi")
        val world = Examples.World(ContextTexts(ApplicationProvider.getApplicationContext()))
        try {
            world.paths.responses["/api/v2/parts/3001/5/sets"] = """{"success":true,
                "item":{"number":"3001","name":"Brick 2 x 4","color_id":5,"color_name":"Red","total_quantity":12},
                "sets":[{"set_number":"75192-1","set_name":"Millennium Falcon","quantity":8,"owner_user_id":1}]}"""
            val vm = world.parts().also { it.loadParts() }
            val images = coil3.ImageLoader.Builder(ctx).build()
            show {
                PartsListAndDetailRoute(vm, images, "", { _, _, _, _ -> }, {}, { _, _, _, _ -> }) { _ ->
                    PartsRoute(vm = vm, imageLoader = images)
                }
            }
            wait("parts") { vm.partsState.value.parts.isNotEmpty() }
            val tile = androidx.compose.ui.test.hasText("Stein 2 x 4", substring = true) and
                androidx.compose.ui.test.hasClickAction()
            compose.onNode(tile).performClick()
            wait("part") { !vm.setItemState.value.fetch.loading }
            val too = compose.onNode(androidx.compose.ui.test.hasContentDescription(ctx.getString(R.string.detail_close)))
                .fetchSemanticsNode().boundsInRoot
            val list = compose.onNode(tile).fetchSemanticsNode().boundsInRoot
            assertTrue("tablet shows the part right of the list ($list / $too)", too.left >= list.right)
            assertTrue(
                "tablet shows the part without a dialog",
                compose.onAllNodes(androidx.compose.ui.test.isDialog()).fetchSemanticsNodes().isEmpty()
            )
            // One pattern for all detail headers: close to the left of the title, the tile marked.
            val title = compose.onNode(
                androidx.compose.ui.test.hasText("Brick 2 x 4") and
                    androidx.compose.ui.test.isHeading()
            ).fetchSemanticsNode().boundsInRoot
            assertTrue("tablet shows the part with close left of the title ($too / $title)", too.right <= title.left)
            compose.onNode(
                tile and SemanticsMatcher.expectValue(
                    SemanticsProperties.Selected, true
                )
            ).fetchSemanticsNode("tile not marked")
        } finally {
            world.close()
        }
    }
}
