package ch.brickinventoryapp.buildlogic.edges

/** A dependency [of] one module [after] another, in the Gradle configuration [configuration]. */
data class ModuleEdge(val of: String, val configuration: String, val after: String) {
    /** testImplementation, kspTest, androidTestImplementation …: what only tests see, the app does not ship. */
    val onlyTest: Boolean get() = "test" in configuration.lowercase()
}

/**
 * Which module may depend on what: app → feature-* → core-*, no area knows another,
 * the core modules in fixed layering. Without Gradle types, so that the convention (ModuleEdgesCheck)
 * and moduleEdgesCheck execute the same rule instead of maintaining two copies.
 */
object ModuleEdges {
    val cores: Map<String, Set<String>> = mapOf(
        "core-model" to emptySet(),
        // UI state without Compose: the state layer holds it, the data layer never sees it.
        "core-ui-state" to setOf("core-model"),
        // The wire format knows domain and display types, not the other way round.
        "core-contract" to setOf("core-model"),
        // Texts, and which text names a server error code.
        "core-resources" to setOf("core-model"),
        "core-network" to setOf("core-model"),
        // Vault and TLS trust lie below Room and the offline store.
        "core-security" to setOf("core-model", "core-network"),
        "core-offline" to setOf("core-model", "core-security"),
        // What the areas see of the data layer: interfaces and their types, without any implementation (state and
        // signals lie in core-data, pure rules in core-model; detekt's modules/core-data-api.yml forbids mutable flows).
        "core-data-api" to setOf("core-model"),
        "core-data" to setOf("core-model", "core-data-api", "core-contract", "core-resources", "core-network", "core-security", "core-offline"),
        // It depends on core-data, never the other way round.
        "core-services" to setOf("core-resources", "core-data-api", "core-data"),
        // Proof of presence on the device (app lock, step guard, Keystore keys): below the UI.
        "core-auth" to setOf("core-model"),
        // The design system knows no domain, not even the lock: its screens are core-ui-auth.
        "core-ui" to setOf("core-model", "core-ui-state", "core-resources"),
        // What core-auth decides, drawn with the design system's building blocks.
        "core-ui-auth" to setOf("core-model", "core-resources", "core-ui", "core-auth"),
        // Only presentation: with data or state it would become the detour on which areas know each other after all.
        "core-ui-inventory" to setOf("core-model", "core-ui-state", "core-resources", "core-ui"),
        // The session lies below the state: it knows neither filters nor ViewModels, and the data layer
        // only through core-data-api; Hilt in the app brings the implementation.
        "core-session" to setOf("core-model", "core-resources", "core-data-api"),
        // The state lies below the UI: screens read it, it knows no Compose component.
        // Trust decisions come through core-data-api (TrustRepository), not from core-security.
        "core-state" to setOf("core-model", "core-ui-state", "core-resources", "core-data-api", "core-session"),
        // Purchases of an entry: two areas show them, so they lie above the state, as a module of their own.
        "core-purchases" to setOf("core-model", "core-ui-state", "core-resources", "core-data-api", "core-session", "core-state"),
        // The environment of the areas (NavController, images, snackbar) above the state.
        "core-navigation" to setOf("core-model", "core-ui-state", "core-session", "core-state"),
    )

    /**
     * Network and vault lie below the state. No area knows the network: address rules come as
     * AddressRules (core-model). The vault only for the sign-in, which checks certificates itself.
     */
    val depthCores: Map<String, Set<String>> = mapOf(
        "core-network" to emptySet(),
        "core-security" to setOf("feature-login"),
        "core-offline" to emptySet(),
        // The areas know the data layer only through core-data-api; Hilt in the app brings the implementation.
        "core-data" to emptySet(),
    )

    /**
     * Core modules without Compose: state, data and everything below. A Compose type there would pull
     * UI below the state, and via it an area would reach what it should not know.
     */
    val withoutUi: Set<String> = setOf(
        "core-model", "core-ui-state", "core-contract", "core-network", "core-security", "core-auth", "core-offline", "core-data-api", "core-data", "core-services",
        "core-session", "core-state", "core-purchases",
    )

    /**
     * Core modules in plain Kotlin: types and interfaces every layer shares. An Android type there
     * (Context, Intent, Uri) would tie the shared language to the platform and its tests to Robolectric.
     */
    val jvmOnly: Set<String> = setOf("core-model", "core-ui-state", "core-contract", "core-data-api")

    /** The violation if [module] applies the Android library plugin although it must stay plain Kotlin. */
    fun androidViolation(module: String): String? =
        if (module in jvmOnly) "$module stays plain Kotlin (ModuleEdges.jvmOnly): use brickinventory.jvm.library" else null

    /** Who includes core-contract: only the repositories translate; the store holds domain types. */
    val wireMarker: Set<String> = setOf("core-data")

    private val uisPlugins = setOf("brickinventory.android.compose", "brickinventory.android.feature", "kotlin.compose")

    /** The violation if [module] with [plugins] (catalog names as in the module script) switches on Compose. */
    fun uiViolation(module: String, plugins: Collection<String>): String? =
        (plugins.toSet() intersect uisPlugins).takeIf { module in withoutUi && it.isNotEmpty() }
            ?.let { "$module lies below the UI and switches on Compose: ${it.sorted()}" }

    /**
     * The ViewModels that may lie in core-state, each with a reason. A ViewModel that only one
     * area needs belongs in that area; here only lies what the activity or several
     * areas share that must not know each other.
     */
    val stateViewModels: Map<String, String> = mapOf(
        "AppViewModel" to "session, snackbar and mandatory masks of the activity; areas see it only via the area environment",
        "AppearanceViewModel" to "design and language: the activity applies them, settings (feature-account) changes them, " +
            "setup (feature-login) offers the language before sign-in",
        "TrustViewModel" to "certificate question above every destination (activity) and in the settings (feature-account)",
        "DevicesSettingsViewModel" to "device switches in feature-account and feature-management",
    )

    /** What does not match between the ViewModels in core-state ([found]) and [stateViewModels]. */
    fun stateViewModelViolations(found: Collection<String>): List<String> =
        (found.toSet() - stateViewModels.keys).map { "$it lies in core-state without a reason in ModuleEdges.stateViewModels" } +
            (stateViewModels.keys - found.toSet()).map { "$it stands in ModuleEdges.stateViewModels but does not lie in core-state" }

    /** Everything [module] builds on, directly or through other core modules. */
    fun below(module: String): Set<String> {
        val seen = mutableSetOf<String>()
        val open = ArrayDeque(cores[module].orEmpty())
        while (open.isNotEmpty()) open.removeFirst().let { if (seen.add(it)) open += cores[it].orEmpty() }
        return seen
    }

    /**
     * A test that needs a module built on its own module checks the layer above, not its own:
     * it belongs there. Areas and app are above every core module.
     */
    private fun reverseTest(k: ModuleEdge): Boolean = k.of.startsWith("core-") &&
        (k.after.startsWith("feature-") || k.after == "app" || k.of in below(k.after) || implemented[k.of] in below(k.after))

    /**
     * An implementation lies where its interfaces lie: whoever builds on core-data-api builds on core-data
     * through Hilt, even without a Gradle edge to it.
     */
    private val implemented: Map<String, String> = mapOf("core-data" to "core-data-api")

    /** The violations among [edges], each as a sentence; empty if all are allowed. */
    fun violations(edges: Collection<ModuleEdge>): List<String> = edges.mapNotNull { k ->
        when {
            // api passes a module on to everyone who knows this one; only core-model is a common language.
            k.configuration == "api" && k.after != "core-model" ->
                "module edges via api only to core-model: ${k.of} → ${k.after}"
            k.onlyTest && reverseTest(k) -> "${k.of} tests with ${k.after}, which builds on ${k.of}: the test belongs in ${k.after}"
            k.onlyTest -> null
            k.after == "core-contract" && k.of !in wireMarker ->
                "${k.of} knows the wire format: only ${wireMarker.sorted().joinToString(" and ")} maps it"
            k.of.startsWith("feature-") && !k.after.startsWith("core-") -> "${k.of} depends on ${k.after}"
            k.of.startsWith("feature-") && k.after in depthCores && k.of !in depthCores.getValue(k.after) ->
                "${k.of} depends on ${k.after}, which lies below the state"
            k.of.startsWith("core-") && k.after !in cores[k.of].orEmpty() ->
                "layering of the core modules: ${k.of} depends on ${k.after}" +
                    if (k.of in cores) "" else " (${k.of} has no rule in ModuleEdges.cores)"
            else -> null
        }
    }.distinct()

    /**
     * Modules that implement what core-data-api and core-model only declare. The app needs them on its
     * classpath for Hilt, but its screens and ViewModels must not reach past the interfaces the areas see.
     */
    val implementations: Set<String> = setOf("core-data", "core-services", "core-network", "core-security", "core-offline")

    /**
     * Files in app/src/main outside di/ that may still name an implementation module, each with a reason.
     * None at present: the Application hands its process-start steps to di/ProcessStart.
     */
    val appWiring: Map<String, String> = emptyMap()

    /** Single names from implementation modules every app file may use, each with a reason. */
    val appSharedNames: Map<String, String> = mapOf(
        "ch.brickinventoryapp.network.util.AppLog" to "the only Logcat writer, debug builds only; it carries no data access",
    )

    private val implementationName = Regex(
        """\bch\.brickinventoryapp\.(${implementations.joinToString("|") { packageStem(it) }})\.[\w.]*\w""",
    )

    /** Every fully qualified name of an implementation module in [source] (imports and inline names). */
    fun implementationNames(source: String): List<String> = implementationName.findAll(source).map { it.value }.distinct().toList()

    /**
     * [names]: per file under app/src/main/java/ch/brickinventoryapp/app (relative path), the names
     * [implementationNames] found. Only di/ (the Hilt modules) and [appWiring] may name an
     * implementation module; everything else goes through core-data-api like an area.
     */
    fun appWiringViolations(names: Map<String, List<String>>): List<String> = names.flatMap { (file, found) ->
        if (file.startsWith("di/") || file in appWiring) {
            emptyList()
        } else {
            found.filterNot { name -> appSharedNames.keys.any { name == it || name.startsWith("$it.") } }.map { name ->
                val module = implementations.first { name.startsWith("ch.brickinventoryapp.${packageStem(it)}.") }
                "app/$file names $name from $module: implementation modules only in app/di/ (ModuleEdges.appWiring)"
            }
        }
    }

    /**
     * The package stem a module's sources live under (`core-ui-inventory` → `uiinventory`): an import
     * then names its module, and no package spreads over two modules. detekt's
     * InvalidPackageDeclaration ties each file's package to its folder; this ties the folder to the module.
     */
    fun packageStem(module: String): String = module.removePrefix("core-").removePrefix("feature-").replace("-", "")

    /** [roots]: the entries directly under `src/<set>/<java|kotlin>/ch/brickinventoryapp`, as `<set>/<name>`. */
    fun packageViolations(module: String, roots: Collection<String>): List<String> =
        roots.filter { it.substringAfterLast('/') != packageStem(module) }
            .map { "$module: src/$it lies outside the package stem ch.brickinventoryapp.${packageStem(module)}" }
}
