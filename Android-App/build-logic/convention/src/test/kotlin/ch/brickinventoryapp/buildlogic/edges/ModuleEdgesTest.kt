package ch.brickinventoryapp.buildlogic.edges

import org.junit.Assert.assertEquals
import org.junit.Test

/** Who maps the wire format, as the violation names them (sorted). */
private const val WIRE = "core-data, core-data-collection, core-data-remote, core-data-share, core-data-sync"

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
 *      (22.12.2026, seen red: the area module testing with the base, which Hilt also serves, counted as reversed);
 *      core-data-collection added to cores["core-data-share"] → red there; core-data-collection removed from
 *      `implemented` → red „a test with core-data-api reaches core-data through Hilt“; removed from depthCores →
 *      red „no area knows network, vault or data layer“
 *   n) packageViolations accepting a second stem for core-ui-shell (the former `uiauth`) → red „Compose below the UI
 *      and packages outside the stem“ (planned, verify in test phase)
 *   o) (21.12.2026) core-data added to cores["core-data-remote"] → red „the transport knows no repository rule“;
 *      core-data-remote removed from depthCores → red there; removed from `implemented` → red there and in
 *      „a test with core-data-api reaches core-data through Hilt“ (its core-data-remote row)
 *
 * Counter-checks (planned, verify in test phase):
 *   p) codeLines without the block-comment state (each line on its own) → red „code lines leave out …“
 *   q) codeLines counting a line that starts with a block comment as comment → red „code lines leave out …“
 *      (the `/* a block */ val b` row)
 *   r) sizeViolation with `>=` instead of `>` → red „a module above the size limit …“ (exactly 6000 passes);
 *      without the generatedSources check → red there (core-contract)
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
        edge("core-model", "feature-finances", "testImplementation") to
            "core-model tests with feature-finances, which builds on core-model: the test belongs in feature-finances",
        edge("core-network", "app", "androidTestImplementation") to
            "core-network tests with app, which builds on core-network: the test belongs in app",
    ))

    @Test
    fun `a test with core-data-api reaches core-data through Hilt`() = assertRows(listOf(
        // core-state builds on core-data-api, so through Hilt on core-data: core-data testing with it is reversed.
        edge("core-data", "core-state", "testImplementation") to
            "core-data tests with core-state, which builds on core-data: the test belongs in core-state",
        edge("core-data-collection", "core-state", "testImplementation") to
            "core-data-collection tests with core-state, which builds on core-data-collection: the test belongs in core-state",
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
        edge("feature-finances", "core-data-remote") to "feature-finances depends on core-data-remote, which lies below the state",
    ))

    @Test
    fun `the data layer's area modules know only the base`() = assertRows(listOf(
        edge("core-data-collection", "core-data") to null,
        edge("core-data-share", "core-data-collection") to "layering of the core modules: core-data-share depends on core-data-collection",
        edge("core-data", "core-data-collection") to "layering of the core modules: core-data depends on core-data-collection",
        edge("core-data-share", "core-data-collection", "testImplementation") to null,
        edge("core-data-collection", "core-data", "testImplementation") to null,
        edge("core-data", "core-data-collection", "testImplementation") to
            "core-data tests with core-data-collection, which builds on core-data: the test belongs in core-data-collection",
        edge("core-data-sync", "core-data-collection", "testFixturesImplementation") to null,
    ))

    @Test
    fun `test edges below the module are allowed`() = assertRows(listOf(
        edge("core-state", "core-network", "testImplementation") to null,
        edge("core-state", "core-contract", "testFixturesImplementation") to null,
        edge("feature-finances", "core-data", "testImplementation") to null,
    ))

    @Test
    fun `only core-data knows the wire format`() = assertRows(listOf(
        edge("core-data", "core-contract") to null,
        edge("core-state", "core-contract") to "core-state knows the wire format: only $WIRE map it",
        edge("feature-finances", "core-contract") to "feature-finances knows the wire format: only $WIRE map it",
    ))

    @Test
    fun `an area depends only on core modules`() = assertRows(listOf(
        edge("feature-finances", "core-state") to null,
        edge("feature-finances", "feature-collection") to "feature-finances depends on feature-collection",
        edge("feature-finances", "app") to "feature-finances depends on app",
    ))

    @Test
    fun `no area knows network, vault or data layer`() = assertRows(listOf(
        edge("feature-login", "core-security") to "feature-login depends on core-security, which lies below the state",
        edge("feature-finances", "core-security") to "feature-finances depends on core-security, which lies below the state",
        edge("feature-login", "core-network") to "feature-login depends on core-network, which lies below the state",
        edge("feature-finances", "core-data") to "feature-finances depends on core-data, which lies below the state",
        edge("feature-finances", "core-data-collection") to "feature-finances depends on core-data-collection, which lies below the state",
        edge("feature-finances", "core-data-api") to null,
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
            listOf("core-state: src/main/java/ch/brickinventoryapp/ui lies outside the package stem ch.brickinventoryapp.state"),
            ModuleEdges.packageViolations("core-state", listOf("main/java/ch/brickinventoryapp/state", "main/java/ch/brickinventoryapp/ui")),
        )
        // A hyphenated module has one stem without hyphens; the package of a former module counts as outside.
        assertEquals(
            listOf("core-ui-shell: src/test/java/ch/brickinventoryapp/uiauth lies outside the package stem ch.brickinventoryapp.uishell"),
            ModuleEdges.packageViolations("core-ui-shell", listOf("main/java/ch/brickinventoryapp/uishell", "test/java/ch/brickinventoryapp/uiauth")),
        )
    }

    @Test
    fun `code lines leave out blank lines and comments`() {
        val source = """
            package ch.brickinventoryapp.parts

            /**
             * A KDoc of two lines.
             */
            class A { // trailing comment, the line holds code
                // a line comment
                /* a block */ val b = 1
                /* a block
                   over two lines */
                val c = "/* in a string */"
            }
        """.trimIndent()
        assertEquals(5, ModuleEdges.codeLines(source))
    }

    @Test
    fun `a module above the size limit is split, generated sources excepted`() {
        assertEquals(null, ModuleEdges.sizeViolation("feature-parts", ModuleEdges.MAX_PRODUCTION_LINES))
        assertEquals(
            "feature-collection holds 6001 lines of production code (allowed: 6000): split it along a package of its own",
            ModuleEdges.sizeViolation("feature-collection", ModuleEdges.MAX_PRODUCTION_LINES + 1),
        )
        assertEquals(null, ModuleEdges.sizeViolation("core-contract", 20_000))
    }

    @Test
    fun `only the app's di names implementation modules`() {
        assertEquals(
            emptyList<String>(),
            ModuleEdges.appWiringViolations(
                mapOf(
                    "di/AppModule.kt" to listOf("ch.brickinventoryapp.dataremote.device.StartDestination"),
                    "di/ProcessStart.kt" to listOf("ch.brickinventoryapp.datasync.services.alarm.PriceAlarmWorker"),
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
            val worker = ch.brickinventoryapp.datasync.services.alarm.PriceAlarmWorker.NAME.
        """.trimIndent()
        assertEquals(
            listOf(
                "ch.brickinventoryapp.data.util.cleanOldPartListOn",
                "ch.brickinventoryapp.security.DeviceLock",
                "ch.brickinventoryapp.datasync.services.alarm.PriceAlarmWorker.NAME",
            ),
            ModuleEdges.implementationNames(source),
        )
    }
}
