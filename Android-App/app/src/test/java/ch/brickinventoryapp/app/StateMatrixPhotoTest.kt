package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.parts.ui.screens.MinifigsRoute
import ch.brickinventoryapp.parts.ui.screens.PartsRoute
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.Load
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
 * connection, so the stored list stands with its time. A detail has no empty state (an unknown set is an error).
 *
 * Counter-checks (planned, verify in test phase):
 *   A  LoadState's ERROR branch showing the empty block → photo diff “state-*-error”
 *   B  OfflineHint left out of GalleryScreen → photo diff “state-gallery-offline” (and the wait for offline times out)
 *   C  the gallery's empty hint replaced by the error hint → photo diff “state-gallery-empty”
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StateMatrixPhotoTest(private val target: String, private val state: String) {

    companion object {
        /** Long enough for the loading block to appear, short enough that no timeout ends it. */
        private const val LOADING_MS = 300L

        /** Destination → the call that decides its state, and the key of its list (null: a detail). */
        private val TARGETS = mapOf(
            "gallery" to ("/api/v2/sets" to "sets"),
            "set-detail" to ("/api/v2/sets/${Examples.SET}" to null),
            "parts" to ("/api/v2/parts" to "parts"),
            "figures" to ("/api/v2/minifigs" to "figs"),
            "wanted" to ("/api/v2/wanted" to "item"),
            "finances" to ("/api/v2/finance/valuation" to "sets"),
        )

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}-{1}")
        fun cases(): List<Array<Any>> = TARGETS.flatMap { (name, call) ->
            listOfNotNull("loading", "empty".takeIf { call.second != null }, "error", "offline").map { arrayOf<Any>(name, it) }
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

    @After
    fun tearDown() {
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
                vm::refresh, { vm.galleryState.value.fetch }, { vm.galleryState.value.offlineStatus != null },
            )
        }
        "set-detail" -> world.setDetail().let { vm ->
            Shown(
                {
                    SetDetailRoute(
                        Examples.SET, vm, serverUrl = "", imageLoader = images, onBack = {}, onDelete = {}, addresses = NetworkAddressRules,
                    )
                },
                // Without network a detail has nothing stored to fall back on: offline is its own error sentence.
                vm::refresh, { vm.setDetailState.value.detailFetch }, { vm.setDetailState.value.detailFetch is Load.Failure },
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
                vm::loadWanted, { vm.wantedState.value.fetch }, { vm.wantedState.value.offlineStatus != null },
            )
        }
        "finances" -> world.finances().let { vm ->
            Shown({ FinanceRoute(vm = vm, imageLoader = images) }, vm::loadValuation, { vm.financeState.value.valuationLoad }) {
                vm.financeState.value.overviewStored
            }
        }
        else -> error("no destination $target")
    }

    /** The sample's answer for [endpoint] with its list [key] emptied; every other field stays. */
    private fun emptied(key: String): String {
        val body = checkNotNull(world.paths.responses[endpoint]) { "no sample answer for $endpoint" }
        val start = body.indexOf("\"$key\":[") + key.length + 3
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
                world.paths.priority = { _, path -> if (path.substringBefore('?') == endpoint) throw IOException("offline") else null }
                s.reload()
                studio.show(name, ready = s.offline, condition = { s.fetch() }) { s.content() }
                studio.pause()
            }
        }
        studio.photo(name)
    }
}
