package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.catalog.ui.CatalogUiState
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailActions
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailScreen
import ch.brickinventoryapp.catalog.ui.screens.CatalogScreen
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogActions
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedItemDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.dataremote.testing.StoreClock
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.parts.ui.screens.MinifigsRoute
import ch.brickinventoryapp.parts.ui.screens.PartsRoute
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.flow.StateFlow
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.io.IOException
import java.util.Locale

/**
 * Every list and detail of the navigation graph in each of its states — loading, empty, error, offline — as a
 * reference photo `state-<destination>-<state>`: a state that looks like another (an error like „nothing here“,
 * offline like an error) shows in the review. Loading holds the answer back with the clock stopped; error answers
 * 500; empty answers the sample with its list emptied; offline first loads, then every call fails like a dead
 * connection, so the stored list stands with its time, or, without a store (catalog, details), the error says
 * offline. Destinations without an empty state are named in [WITHOUT_EMPTY] with the reason.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  LoadState's ERROR branch showing the empty block → photo diff “state-*-error”
 *   B  OfflineHint left out of GalleryScreen → photo diff “state-gallery-offline” (and the wait for offline times out)
 *   C  the gallery's empty hint replaced by the error hint → photo diff “state-gallery-empty”
 *   D  CatalogScreen's error branch dropped (the grid stays empty) → photo diff “state-catalog-error”
 *   E  the catalog detail's ErrorHint replaced by the spinner → photo diff “state-catalog-detail-error”
 *      (and “… -offline” times out waiting for the failure)
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   F  the gallery's offline state never set → red “photo[gallery-offline]” (the wait for offline times out)
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StateMatrixPhotoTest(private val target: String, private val state: String) {

    companion object {
        /** Long enough for the loading block to appear, short enough that no timeout ends it. */
        private const val LOADING_MS = 300L

        /** 29.10.2026, 10:00 UTC, the sample chart's last day: the offline hint names it as the stored state. */
        private const val STORED_AT = 1_793_268_000_000L

        /** The catalog set of the catalog detail and of the wishlist item detail (the sample's first wish). */
        private const val CATALOG_SET = "10305-1"

        /** Destination → the call that decides its state, and the key of its list (null: a detail). */
        private val TARGETS = mapOf(
            "gallery" to ("/api/v2/sets" to "sets"),
            "set-detail" to ("/api/v2/sets/${Examples.SET}" to null),
            "parts" to ("/api/v2/parts" to "parts"),
            "figures" to ("/api/v2/minifigs" to "figs"),
            "wanted" to ("/api/v2/wanted" to "item"),
            "wanted-detail" to ("/api/v2/catalog/sets/$CATALOG_SET" to null),
            "finances" to ("/api/v2/finance/valuation" to "sets"),
            "catalog" to ("/api/v2/catalog/sets" to "sets"),
            "catalog-detail" to ("/api/v2/catalog/sets/$CATALOG_SET" to null),
        )

        /** Destinations without an empty state, and why. */
        private val WITHOUT_EMPTY = mapOf(
            "set-detail" to "one set from the gallery: an unknown one is an error, not an empty page",
            "wanted-detail" to "one item from the wishlist: without its catalog data the detail shows the error",
            "catalog-detail" to "one catalog set: the server answers an unknown one with an error",
        )

        /** An account without a purchase: the finances' head comes from a call of its own and has to be empty too. */
        private const val EMPTY_OVERVIEW = """{"success":true,"as_of":"2026-10-29T08:00:00.000Z","currency":"CHF",
            "prices_oldest_at":null,
            "cards":{"cost_basis":null,"market_value":0.0,"pnl_amount":null,"pnl_percent":null,"total_paid":0.0,
                "total_market_value":0.0,"cost_partial":false,"value_partial":false},
            "positions":{"total":0,"valued":0,"without_market_price":0,"without_purchase_price":0,"estimated_purchase_prices":0,
                "foreign_currency_purchases":0},
            "excluded":{"without_market_price_cost":0.0,"without_purchase_price_value":0.0},
            "sections":{"sets":{"purchase":0.0,"value":0.0},"parts":{"purchase":0.0,"value":0.0},"figs":{"purchase":0.0,"value":0.0}},
            "price_range":null,
            "chart":{"period":"week","resolution":"day","enough_history":false,"points":[],"x_ticks":[],"y_ticks":[],
                "reference_line":null,"change":null}}"""

        /** The catalog's answers; SampleWorld holds none, since only these photos ask the catalog. */
        private val CATALOG = mapOf(
            "/api/v2/catalog/meta" to """{"success":true,"themes":[],"year_counts":[]}""",
            "/api/v2/catalog/year-distribution" to """{"success":true,"years":[]}""",
            "/api/v2/catalog/sets" to """{"success":true,"total":2,"page":1,"page_size":60,"pages":1,"sets":[
                {"set_number":"10305-1","name":"Lion Knights' Castle","year":2022,"image_local":"/beispiel/set1.png"},
                {"set_number":"10294-1","name":"Titanic","year":2021,"image_local":"/beispiel/set2.png"}]}""",
            "/api/v2/catalog/sets/$CATALOG_SET" to """{"success":true,"set":{"set_number":"10305-1",
                "name":"Lion Knights' Castle","year":2022,"theme_name":"Icons","num_parts":4514,
                "image_local":"/beispiel/set1.png","minifigs":22}}""",
            "/api/v2/wanted/$CATALOG_SET/prices" to """{"success":true,"currency":"CHF",
                "current":{"N":{"condition":"N","avg_price":399.9,"min_price":379.0,"max_price":419.0}}}""",
            "/api/v2/sets/$CATALOG_SET/price-history" to """{"success":true,"set_number":"10305-1","currency":"CHF",
                "by_condition":{"N":{"market_price":399.9}},
                "chart":{"values":[{"name":"N","values":[{"x":"2026-09-01","y":389.0},{"x":"2026-10-01","y":399.9}],"firstRealIndex":0}],
                         "x":["2026-09-01","2026-10-01"]}}""",
        )

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}-{1}")
        fun cases(): List<Array<Any>> = TARGETS.keys.flatMap { name ->
            listOfNotNull("loading", "empty".takeIf { name !in WITHOUT_EMPTY }, "error", "offline").map { arrayOf<Any>(name, it) }
        }
    }

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = Examples.World(ContextTexts(ctx))
    private val studio = PhotoStudio(compose) { name, ready, condition ->
        driveUntil(name, requests = { world.paths.requests.size }, condition = condition, ready = ready)
    }
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()
    private val endpoint = TARGETS.getValue(target).first

    init {
        world.paths.responses.putAll(CATALOG)
        StoreClock.now = { STORED_AT }
    }

    @After
    fun tearDown() {
        StoreClock.now = System::currentTimeMillis
        Locale.setDefault(before)
        world.close()
    }

    /** One destination: what it draws, how it fetches again and how its fetch stands. */
    private class Shown(
        val content: @Composable () -> Unit,
        val reload: () -> Unit,
        val fetch: () -> Load<*>,
        val offline: () -> Boolean,
    )

    private fun shown(): Shown = when (target) {
        "gallery" -> world.gallery().let { vm ->
            Shown(
                { GalleryRoute(vm = vm, entryVm = world.entry(), imageLoader = images, onScanBarcode = {}, onSetClick = {}) },
                vm::refresh,
                { vm.galleryState.value.fetch },
                { vm.galleryState.value.offlineStatus != null },
            )
        }
        "set-detail" -> world.setDetail().let { vm ->
            Shown(
                {
                    SetDetailRoute(
                        Examples.SET,
                        vm,
                        serverUrl = "",
                        imageLoader = images,
                        onBack = {},
                        onDelete = {},
                        addresses = NetworkAddressRules,
                    )
                },
                // Without network a detail has nothing stored to fall back on: offline is its own error sentence.
                vm::refresh,
                { vm.setDetailState.value.detailFetch },
                { vm.setDetailState.value.detailFetch is Load.Failure },
            )
        }
        "parts" -> world.parts().let { vm ->
            Shown({ PartsRoute(vm = vm, imageLoader = images) }, vm::loadParts, { vm.partsState.value.partsFetch }) {
                vm.partsState.value.partsOfflineStatus != null
            }
        }
        "figures" -> world.figures().let { vm ->
            Shown({ MinifigsRoute(vm = vm, imageLoader = images) }, { vm.loadMinifigs() }, { vm.minifigsState.value.minifigsFetch }) {
                vm.minifigsState.value.minifigsOfflineStatus != null
            }
        }
        "wanted" -> world.wantedList().let { vm ->
            Shown(
                { WantedRoute(vm = vm, imageLoader = images, onScan = {}, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules) },
                vm::loadWanted,
                { vm.wantedState.value.fetch },
                { vm.wantedState.value.offlineStatus != null },
            )
        }
        "wanted-detail" -> world.wantedList().let { vm ->
            // Before its first answer the detail names no set: until then it counts as loading.
            val fetch = { vm.wantedItemDetailState.value.let { if (it.setNumber == null) Load.Loads else it.fetch } }
            Shown(
                {
                    WantedItemDetailRoute(
                        vm,
                        CATALOG_SET,
                        Condition.NEW,
                        images,
                        onBack = {},
                        addresses = NetworkAddressRules,
                    )
                },
                { vm.loadWantedItemDetail(CATALOG_SET) },
                fetch,
                { fetch() is Load.Failure },
            )
        }
        "finances" -> world.finances().let { vm ->
            val reload = {
                vm.loadValuation()
                vm.loadOverview(vm.financeState.value.period)
            }
            Shown({ FinanceRoute(vm = vm, imageLoader = images) }, reload, { vm.financeState.value.valuationLoad }) {
                vm.financeState.value.overviewStored
            }
        }
        else -> catalogShown()
    }

    /** The catalog's pages, built from their module-internal ViewModels. */
    private fun catalogShown(): Shown = when (target) {
        "catalog" -> catalogVm().let { vm ->
            val actions = vm as CatalogActions
            val state = vm.stateOf<CatalogUiState>("getState")
            Shown(
                {
                    val shown by state.collectAsState()
                    CatalogScreen(shown, serverUrl = "", catalog = actions, imageLoader = images, onSetClick = {})
                },
                // Without a store the stored list cannot stand: offline is the error that says so.
                actions::loadCatalogSets,
                { state.value.fetch },
                { state.value.fetch is Load.Failure },
            )
        }
        "catalog-detail" -> catalogDetailVm().let { vm ->
            val detail = vm.stateOf<Load<CatalogDetailView>>("getDetail")
            val again: () -> Unit = { vm.javaClass.getMethod("retry").invoke(vm) }
            Shown(
                {
                    val loaded by detail.collectAsState()
                    CatalogDetailScreen(
                        CATALOG_SET,
                        loaded,
                        images,
                        serverUrl = "",
                        actions = object : CatalogDetailActions {
                            override fun retry() = again()
                        },
                        addresses = NetworkAddressRules,
                    )
                },
                again,
                { detail.value },
                { detail.value is Load.Failure },
            )
        }
        else -> error("no destination $target")
    }

    /** The catalog's ViewModels are module-internal: built the way Hilt builds them (as CatalogDetailServerTest). */
    @Suppress("UNCHECKED_CAST")
    private fun catalogVm(): ViewModel {
        val t = world.t
        val type = Class.forName("ch.brickinventoryapp.catalog.ui.viewmodel.CatalogViewModel")
        val vm = type.constructors.single().newInstance(
            testCatalogRepository(t.api),
            t.messages,
            ContextTexts(ctx),
            tracking(),
            t.scrollMemory,
            SavedStateHandle(),
        ) as ViewModel
        return t.track(vm).shown { it.stateOf<CatalogUiState>("getState") }
    }

    private fun catalogDetailVm(): ViewModel {
        val t = world.t
        val type = Class.forName("ch.brickinventoryapp.catalog.ui.viewmodel.CatalogDetailViewModel")
        val handle = SavedStateHandle(mapOf("setNumber" to CATALOG_SET, "add" to false))
        val vm = type.constructors.single().newInstance(testCatalogRepository(t.api), tracking(), handle) as ViewModel
        return t.track(vm).shown { it.stateOf<Load<CatalogDetailView>>("getDetail") }
    }

    private fun tracking(): Any = Class.forName("ch.brickinventoryapp.catalog.ui.viewmodel.WantedTracking")
        .constructors.single().newInstance(world.t.wantedList(), world.t.alerts())

    @Suppress("UNCHECKED_CAST")
    private fun <T> ViewModel.stateOf(getter: String): StateFlow<T> = javaClass.getMethod(getter).invoke(this) as StateFlow<T>

    /** The sample's answer for [endpoint] with its list [key] emptied; every other field stays. */
    private fun emptied(key: String): String {
        val body = checkNotNull(world.paths.responses[endpoint]) { "no sample answer for $endpoint" }
        val start = body.indexOf("\"$key\":[") + key.length + 4
        var depth = 1
        var end = start
        while (depth > 0) {
            when (body[end]) {
                '[' -> depth++
                ']' -> depth--
            }
            end++
        }
        return body.substring(0, start) + "]" + body.substring(end).replaceFirst(Regex("\"total\":\\d+"), "\"total\":0")
    }

    @Test
    fun photo() {
        studio.germanBeforeLoading()
        val name = "state-$target-$state"
        when (state) {
            "loading" -> {
                world.paths.missing += endpoint
                val s = shown().also { it.reload() }
                compose.mainClock.autoAdvance = false
                studio.show(name, wait = false) { s.content() }
                compose.mainClock.advanceTimeBy(LOADING_MS)
            }
            "empty" -> {
                if (target == "finances") world.paths.responses["/api/v2/finance/overview"] = EMPTY_OVERVIEW
                world.paths.responses[endpoint] = emptied(checkNotNull(TARGETS.getValue(target).second))
                val s = shown().also { it.reload() }
                studio.show(name, ready = { s.fetch().let { it is Load.Data } }, condition = { s.fetch() }) { s.content() }
                studio.pause()
            }
            "error" -> {
                world.paths.codes[endpoint] = 500
                val s = shown().also { it.reload() }
                studio.show(name, ready = { s.fetch() is Load.Failure }, condition = { s.fetch() }) { s.content() }
                studio.pause()
            }
            "offline" -> {
                val s = shown().also { it.reload() }
                driveUntil("$name (stored)", requests = { world.paths.requests.size }, ready = { s.fetch() is Load.Data })
                // Offline is the whole device: a page whose stored part comes from a second call loses that one too.
                world.paths.priority = { _, _ -> throw IOException("offline") }
                s.reload()
                studio.show(name, ready = s.offline, condition = { s.fetch() }) { s.content() }
                studio.pause()
            }
        }
        studio.photo(name)
    }
}
