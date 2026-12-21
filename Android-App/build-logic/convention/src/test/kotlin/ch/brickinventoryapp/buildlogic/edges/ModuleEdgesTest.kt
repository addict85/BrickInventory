package ch.brickinventoryapp.buildlogic.edges

import org.junit.Assert.assertEquals
import org.junit.Test

/** Who maps the wire format, as the violation names them (sorted). */
private const val WIRE = "core-data, core-data-account, core-data-collection, core-data-remote, core-data-share, core-data-sync"

/**
 * Table tests for the graph rule: each row plants one edge and names the violation it must yield
 * (or none). One allowed and one forbidden edge per branch of [ModuleEdges.violations].
 *
 * Counter-checks (02.12.2026, each alone, seen red):
 *   a) the `api` branch without `k.after != "core-model"` → red „api only to core-model“
 *   b) reverseTest without the `implemented` lookup → red „a test with core-data-api …“
 *   c) `k.onlyTest -> null` removed → red „test edges below the module are allowed“
 *   d) the wire-format branch removed → red „only core-data knows the wire format“
 *   e) the depthCores branch removed → red „no area knows network, vault or data layer“
 *   f) core-network back in cores["core-state"] → red „core-state does not know the network“ and
 *      „the same violation is reported once“
 *   g) stateViewModelViolations without the second half → red „a listed ViewModel must exist“
 *   h) core-data-api removed from jvmOnly → red „the shared plain-Kotlin modules refuse Android“;
 *      core-ui-state removed → red there too
 *   i) appWiringViolations without the `di/` branch → red „only the app's di names implementation modules“;
 *      `startsWith("di/")` as `contains("di/")` → red there too (nav/di/ must not count)
 *   j) the name pattern without `\b` and the trailing `\.` → red „implementation names in a source …“
 *      (dataapi and xch.brickinventoryapp were taken for core-data)
 *   k) core-auth back in cores["core-ui"] → red „the design system draws no lock“
 *   l) core-network back in cores["core-security"] → red „vault and network rules do not know each other“
 *   m) reverseTest without `&& k.after !in implemented` → red „the data layer's area modules know only the base“
 *      (19.12.2026, seen red: a sibling's test fixtures counted as reversed). Not run separately, by the same
 *      branches as above: core-data-collection added to cores["core-data-account"] or core-data-account to
 *      cores["core-data"] → red there; an area module removed from `implemented` → red „a test with core-data-api
 *      reaches core-data through Hilt“; one removed from depthCores → red „no area knows network, vault or data layer“
 *   n) packageViolations back on packageStem alone → red „Compose below the UI and packages outside the stem“
 *      (the merged stem `log` of core-resources counts as outside)
 *   o) (21.12.2026) core-data added to cores["core-data-remote"] → red „the transport knows no repository rule“;
 *      core-data-remote removed from depthCores → red there; removed from `implemented` → red there and in
 *      „a test with core-data-api reaches core-data through Hilt“ (its core-data-remote row)
 */
class ModuleEdgesTest {

    private fun edge(of: String, after: String, configuration: String = "implementation") = ModuleEdge(of, configuration, after)

    private fun assertRows(rows: List<Pair<ModuleEdge, String?>>) {
        for ((edge, expected) in rows) {
            assertEquals(edge.toString(), listOfNotNull(expected), ModuleEdges.violations(listOf(edge)))
        }
    }

    @Test
    fun `api only to core-model`() = assertRows(listOf(
        edge("core-state", "core-model", "api") to null,
        edge("core-state", "core-ui-state", "api") to "module edges via api only to core-model: core-state → core-ui-state",
    ))

    @Test
    fun `a test that needs a module built on its own belongs in the layer above`() = assertRows(listOf(
        edge("core-state", "core-ui-shell", "testImplementation") to
            "core-state tests with core-ui-shell, which builds on core-state: the test belongs in core-ui-shell",
        edge("core-model", "feature-parts", "testImplementation") to
            "core-model tests with feature-parts, which builds on core-model: the test belongs in feature-parts",
        edge("core-network", "app", "androidTestImplementation") to
            "core-network tests with app, which builds on core-network: the test belongs in app",
    ))

    @Test
    fun `a test with core-data-api reaches core-data through Hilt`() = assertRows(listOf(
        // core-state builds on core-data-api, so through Hilt on core-data: core-data testing with it is reversed.
        edge("core-data", "core-state", "testImplementation") to
            "core-data tests with core-state, which builds on core-data: the test belongs in core-state",
        edge("core-data-account", "core-state", "testImplementation") to
            "core-data-account tests with core-state, which builds on core-data-account: the test belongs in core-state",
        edge("core-data-remote", "core-state", "testImplementation") to
            "core-data-remote tests with core-state, which builds on core-data-remote: the test belongs in core-state",
    ))

    @Test
    fun `the transport knows no repository rule`() = assertRows(listOf(
        edge("core-data", "core-data-remote") to null,
        edge("core-data-sync", "core-data-remote") to null,
        edge("core-data-remote", "core-data") to "layering of the core modules: core-data-remote depends on core-data",
        edge("core-data-remote", "core-data", "testImplementation") to
            "core-data-remote tests with core-data, which builds on core-data-remote: the test belongs in core-data",
        edge("core-data", "core-data-remote", "testFixturesApi") to null,
        edge("feature-parts", "core-data-remote") to "feature-parts depends on core-data-remote, which lies below the state",
    ))

    @Test
    fun `the data layer's area modules know only the base`() = assertRows(listOf(
        edge("core-data-account", "core-data") to null,
        edge("core-data-account", "core-data-collection") to "layering of the core modules: core-data-account depends on core-data-collection",
        edge("core-data", "core-data-account") to "layering of the core modules: core-data depends on core-data-account",
        edge("core-data-collection", "core-data-account", "testImplementation") to null,
        edge("core-data-account", "core-data", "testImplementation") to null,
        edge("core-data", "core-data-account", "testImplementation") to
            "core-data tests with core-data-account, which builds on core-data: the test belongs in core-data-account",
        edge("core-data-sync", "core-data-collection", "testFixturesImplementation") to null,
    ))

    @Test
    fun `test edges below the module are allowed`() = assertRows(listOf(
        edge("core-state", "core-network", "testImplementation") to null,
        edge("core-state", "core-contract", "testFixturesImplementation") to null,
        edge("feature-parts", "core-data", "testImplementation") to null,
    ))

    @Test
    fun `only core-data knows the wire format`() = assertRows(listOf(
        edge("core-data", "core-contract") to null,
        edge("core-state", "core-contract") to "core-state knows the wire format: only $WIRE map it",
        edge("feature-parts", "core-contract") to "feature-parts knows the wire format: only $WIRE map it",
    ))

    @Test
    fun `an area depends only on core modules`() = assertRows(listOf(
        edge("feature-parts", "core-state") to null,
        edge("feature-parts", "feature-collection") to "feature-parts depends on feature-collection",
        edge("feature-parts", "app") to "feature-parts depends on app",
    ))

    @Test
    fun `no area knows network, vault or data layer`() = assertRows(listOf(
        edge("feature-login", "core-security") to "feature-login depends on core-security, which lies below the state",
        edge("feature-parts", "core-security") to "feature-parts depends on core-security, which lies below the state",
        edge("feature-login", "core-network") to "feature-login depends on core-network, which lies below the state",
        edge("feature-parts", "core-data") to "feature-parts depends on core-data, which lies below the state",
        edge("feature-parts", "core-data-collection") to "feature-parts depends on core-data-collection, which lies below the state",
        edge("feature-parts", "core-data-api") to null,
    ))

    @Test
    fun `the design system draws no lock`() = assertRows(listOf(
        edge("core-ui-shell", "core-auth") to null,
        edge("core-ui-shell", "core-ui") to null,
        edge("core-ui", "core-auth") to "layering of the core modules: core-ui depends on core-auth",
    ))

    @Test
    fun `vault and network rules do not know each other`() = assertRows(listOf(
        edge("core-security", "core-resources") to null,
        edge("core-security", "core-network") to "layering of the core modules: core-security depends on core-network",
        edge("core-network", "core-security") to "layering of the core modules: core-network depends on core-security",
        edge("core-security", "core-network", "testImplementation") to null,
    ))

    @Test
    fun `core-state does not know the network`() = assertRows(listOf(
        edge("core-state", "core-data-api") to null,
        edge("core-state", "core-network") to "layering of the core modules: core-state depends on core-network",
        edge("core-ui-shell", "core-network") to "layering of the core modules: core-ui-shell depends on core-network",
        edge("core-model", "core-ui-state") to "layering of the core modules: core-model depends on core-ui-state",
        edge("core-unknown", "core-model") to
            "layering of the core modules: core-unknown depends on core-model (core-unknown has no rule in ModuleEdges.cores)",
    ))

    @Test
    fun `the same violation is reported once`() {
        val twice = listOf(edge("core-state", "core-network"), edge("core-state", "core-network", "implementation"))
        assertEquals(1, ModuleEdges.violations(twice).size)
    }

    @Test
    fun `a listed ViewModel must exist, an unlisted one must not`() {
        val listed = ModuleEdges.stateViewModels.keys
        assertEquals(emptyList<String>(), ModuleEdges.stateViewModelViolations(listed))
        assertEquals(
            listOf(
                "PartsViewModel lies in core-state without a reason in ModuleEdges.stateViewModels",
                "TrustViewModel stands in ModuleEdges.stateViewModels but does not lie in core-state",
            ),
            ModuleEdges.stateViewModelViolations(listed - "TrustViewModel" + "PartsViewModel"),
        )
    }

    @Test
    fun `the shared plain-Kotlin modules refuse Android`() {
        assertEquals(null, ModuleEdges.androidViolation("core-data"))
        assertEquals(
            "core-data-api stays plain Kotlin (ModuleEdges.jvmOnly): use brickinventory.jvm.library",
            ModuleEdges.androidViolation("core-data-api"),
        )
        assertEquals(
            "core-ui-state stays plain Kotlin (ModuleEdges.jvmOnly): use brickinventory.jvm.library",
            ModuleEdges.androidViolation("core-ui-state"),
        )
    }

    @Test
    fun `Compose below the UI and packages outside the stem`() {
        assertEquals(null, ModuleEdges.uiViolation("core-ui", listOf("brickinventory.android.compose")))
        assertEquals(
            "core-state lies below the UI and switches on Compose: [kotlin.compose]",
            ModuleEdges.uiViolation("core-state", listOf("kotlin.compose", "ksp")),
        )
        assertEquals(
            listOf("core-ui-inventory: src/main/java/ch/brickinventoryapp/ui lies outside the package stems ch.brickinventoryapp.uiinventory"),
            ModuleEdges.packageViolations("core-ui-inventory", listOf("main/java/ch/brickinventoryapp/uiinventory", "main/java/ch/brickinventoryapp/ui")),
        )
        // A merged module keeps the stem of the module it took in, and only that one.
        assertEquals(
            listOf("core-resources: src/main/java/ch/brickinventoryapp/ui lies outside the package stems " +
                "ch.brickinventoryapp.log, ch.brickinventoryapp.resources"),
            ModuleEdges.packageViolations("core-resources", listOf("main/java/ch/brickinventoryapp/log", "main/java/ch/brickinventoryapp/resources",
                "main/java/ch/brickinventoryapp/ui")),
        )
    }

    @Test
    fun `only the app's di names implementation modules`() {
        assertEquals(
            emptyList<String>(),
            ModuleEdges.appWiringViolations(
                mapOf(
                    "di/AppModule.kt" to listOf("ch.brickinventoryapp.dataremote.device.StartDestination"),
                    "di/ProcessStart.kt" to listOf("ch.brickinventoryapp.services.alarm.PriceAlarmWorker"),
                ),
            ),
        )
        assertEquals(
            listOf(
                "app/csv/CsvImportViewModel.kt names ch.brickinventoryapp.data.stream.CsvImportRepository from core-data: " +
                    "implementation modules only in app/di/ (ModuleEdges.appWiring)",
                "app/nav/di/Hidden.kt names ch.brickinventoryapp.security.Transcript from core-security: " +
                    "implementation modules only in app/di/ (ModuleEdges.appWiring)",
                "app/MainActivity.kt names ch.brickinventoryapp.network.util.NetworkPolicy from core-network: " +
                    "implementation modules only in app/di/ (ModuleEdges.appWiring)",
                "app/BrickInventoryApp.kt names ch.brickinventoryapp.dataremote.di.Scopes from core-data-remote: " +
                    "implementation modules only in app/di/ (ModuleEdges.appWiring)",
            ),
            ModuleEdges.appWiringViolations(
                mapOf(
                    "csv/CsvImportViewModel.kt" to listOf("ch.brickinventoryapp.data.stream.CsvImportRepository"),
                    "nav/di/Hidden.kt" to listOf("ch.brickinventoryapp.security.Transcript"),
                    "MainActivity.kt" to listOf("ch.brickinventoryapp.network.util.NetworkPolicy"),
                    "BrickInventoryApp.kt" to listOf("ch.brickinventoryapp.dataremote.di.Scopes"),
                ),
            ),
        )
    }

    @Test
    fun `implementation names in a source, imports and inline`() {
        val source = """
            import ch.brickinventoryapp.dataapi.device.TrustRepository
            import ch.brickinventoryapp.data.util.cleanOldPartListOn
            import xch.brickinventoryapp.data.Foreign
            val lock = ch.brickinventoryapp.security.DeviceLock { false }
            val worker = ch.brickinventoryapp.services.alarm.PriceAlarmWorker.NAME.
        """.trimIndent()
        assertEquals(
            listOf(
                "ch.brickinventoryapp.data.util.cleanOldPartListOn",
                "ch.brickinventoryapp.security.DeviceLock",
                "ch.brickinventoryapp.services.alarm.PriceAlarmWorker.NAME",
            ),
            ModuleEdges.implementationNames(source),
        )
    }
}
