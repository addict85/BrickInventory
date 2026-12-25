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
        // The Android base core-model cannot hold: texts (and which text names a server error code), and the only
        // Logcat writer, whose debug gate is this module's BuildConfig.
        "core-resources" to setOf("core-model"),
        "core-network" to setOf("core-model"),
        // Vault and TLS trust lie below Room and the offline store, and beside the network rules: the request
        // key's interface (RequestSigner) lies in core-model, so neither knows the other.
        "core-security" to setOf("core-model", "core-resources"),
        "core-offline" to setOf("core-model", "core-security"),
        // What the areas see of the data layer: interfaces and their types, without any implementation (state and
        // signals lie in core-data, pure rules in core-model; detekt's modules/core-data-api.yml forbids mutable flows).
        "core-data-api" to setOf("core-model"),
        // The transport: clients, Retrofit interfaces, token, sign-out jobs and device stores. It sends and reads
        // responses (safeCall) but knows no repository rule, so the rules can change without touching the clients.
        "core-data-remote" to setOf("core-model", "core-data-api", "core-contract", "core-resources", "core-network", "core-security", "core-offline"),
        // The base on the transport: session, caches, files, streams and the rules every repository shares.
        "core-data" to setOf("core-model", "core-data-api", "core-contract", "core-resources", "core-network", "core-security", "core-offline",
            "core-data-remote"),
        // The area repositories (stock and account) on the base, which knows them not: what they share with sync
        // and shares lies in core-data. Only the app binds them, no area sees them.
        "core-data-collection" to setOf("core-model", "core-data-api", "core-contract", "core-resources", "core-network", "core-offline", "core-data",
            "core-data-remote"),
        // Background work above the repositories: the outbox sends with their Retrofit interfaces and request
        // builders; the other jobs (CSV, PDF, price alert, parts-list provider) write notifications with its texts.
        "core-data-sync" to setOf("core-model", "core-data-api", "core-contract", "core-resources", "core-offline", "core-data",
            "core-data-remote"),
        // Shares: a client per share server with the data layer's TLS rules and Retrofit interfaces, above them.
        "core-data-share" to setOf("core-model", "core-data-api", "core-contract", "core-network", "core-security", "core-data", "core-data-remote"),
        // Proof of presence on the device (app lock, step guard, Keystore keys): below the UI.
        "core-auth" to setOf("core-model"),
        // Design system: only presentation. With data or state it
        // would become the detour on which areas know each other after all; the lock's screens are in core-ui-shell.
        "core-ui" to setOf("core-model", "core-ui-state", "core-resources"),
        // The domain building blocks several areas and the guest view draw, on the design system: still only
        // presentation, for the same reason as core-ui.
        "core-ui-inventory" to setOf("core-model", "core-ui-state", "core-resources", "core-ui"),
        // Session, scope and the ViewModels several areas share lie below the UI: screens read them, they know no
        // Compose component, and the data layer only through core-data-api (Hilt in the app brings the implementation).
        // Trust decisions come through core-data-api (TrustRepository), not from core-security.
        "core-state" to setOf("core-model", "core-ui-state", "core-resources", "core-data-api"),
        // What every area gets from the app's frame, in Compose above the state: the area environment (NavController,
        // images, snackbar) and the screens of what core-auth decides, drawn with the design system's building blocks.
        "core-ui-shell" to setOf("core-model", "core-ui-state", "core-resources", "core-ui", "core-auth", "core-state"),
    )

    /**
     * Network, vault, offline store and data layer lie below the state; no area knows them. Address rules come as
     * AddressRules (core-model), trust as TrustRepository and LoginTrust, the rest through core-data-api;
     * Hilt in the app brings the implementation.
     */
    val depthCores: Set<String> = setOf(
        "core-network", "core-security", "core-offline", "core-data-remote", "core-data", "core-data-collection", "core-data-sync",
        "core-data-share",
    )

    /**
     * Core modules without Compose: state, data and everything below. A Compose type there would pull
     * UI below the state, and via it an area would reach what it should not know.
     */
    val withoutUi: Set<String> = setOf(
        "core-model", "core-resources", "core-ui-state", "core-contract", "core-network", "core-security", "core-auth", "core-offline", "core-data-api", "core-data-remote",
        "core-data", "core-data-collection", "core-data-sync", "core-data-share", "core-state",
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
    val wireMarker: Set<String> = setOf("core-data-remote", "core-data", "core-data-collection", "core-data-share", "core-data-sync")

    private val uisPlugins = setOf("brickinventory.android.compose", "brickinventory.android.feature", "kotlin.compose")

    /** The violation if [module] with [plugins] (catalog names as in the module script) switches on Compose. */
    fun uiViolation(module: String, plugins: Collection<String>): String? =
        (plugins.toSet() intersect uisPlugins).takeIf { module in withoutUi && it.isNotEmpty() }
            ?.let { "$module lies below the UI and switches on Compose: ${it.sorted()}" }

    /**
     * The ViewModels that may lie in core-state, each with a reason. A ViewModel that only one
     * area needs belongs in that area; here only lies what the activity or several
     * areas share that must not know each other. DevicesSettingsViewModel and PurchasesViewModel each serve one
     * area now; their reasons say what keeps them here until they move.
     */
    val stateViewModels: Map<String, String> = mapOf(
        "AppViewModel" to "session, snackbar and mandatory masks of the activity; areas see it only via the area environment",
        "AppearanceViewModel" to "design and language: the activity applies them, settings (feature-account) changes them, " +
            "setup (feature-login) offers the language before sign-in",
        "TrustViewModel" to "certificate question above every destination (activity) and in the settings (feature-account)",
        "DevicesSettingsViewModel" to "device switches in the settings (feature-account) and the admins' monitoring (feature-management); " +
            "moving it renames a class of the baseline profile, a change of its own",
        "PurchasesViewModel" to "purchases of a set (feature-collection) and of a manual part or figure (feature-parts), the app's test " +
            "world builds it; it uses DeletionMark, whose constructor stays internal to core-state",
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
     * it belongs there. Areas and app are above every core module. Through Hilt that holds for whoever uses the
     * interfaces an implementation serves; another implementation of them (base or sibling area module) does not
     * use this one, so a test may build on it.
     */
    private fun reverseTest(k: ModuleEdge): Boolean = k.of.startsWith("core-") &&
        (k.after.startsWith("feature-") || k.after == "app" || k.of in below(k.after) ||
            (implemented[k.of] in below(k.after) && k.after !in implemented))

    /**
     * An implementation lies where its interfaces lie: whoever builds on core-data-api builds on core-data-remote,
     * core-data and its area modules through Hilt, even without a Gradle edge to them.
     */
    private val implemented: Map<String, String> =
        listOf("core-data-remote", "core-data", "core-data-collection").associateWith { "core-data-api" }

    /** The violations among [edges], each as a sentence; empty if all are allowed. */
    fun violations(edges: Collection<ModuleEdge>): List<String> = edges.mapNotNull { k ->
        when {
            // api passes a module on to everyone who knows this one; only core-model is a common language.
            k.configuration == "api" && k.after != "core-model" ->
                "module edges via api only to core-model: ${k.of} → ${k.after}"
            k.onlyTest && reverseTest(k) -> "${k.of} tests with ${k.after}, which builds on ${k.of}: the test belongs in ${k.after}"
            k.onlyTest -> null
            k.after == "core-contract" && k.of !in wireMarker ->
                "${k.of} knows the wire format: only ${wireMarker.sorted().joinToString(", ")} map it"
            k.of.startsWith("feature-") && !k.after.startsWith("core-") -> "${k.of} depends on ${k.after}"
            k.of.startsWith("feature-") && k.after in depthCores ->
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
    val implementations: Set<String> = setOf(
        "core-data-remote", "core-data", "core-data-collection", "core-data-sync", "core-data-share", "core-network", "core-security", "core-offline",
    )

    /**
     * Files in app/src/main outside di/ that may still name an implementation module, each with a reason.
     * None at present: the Application hands its process-start steps to di/ProcessStart.
     */
    val appWiring: Map<String, String> = emptyMap()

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
            found.map { name ->
                val module = implementations.first { m -> name.startsWith("ch.brickinventoryapp.${packageStem(m)}.") }
                "app/$file names $name from $module: implementation modules only in app/di/ (ModuleEdges.appWiring)"
            }
        }
    }

    /**
     * The package stem a module's sources live under (`core-data-remote` → `dataremote`): an import
     * then names its module, and no package spreads over two modules. detekt's
     * InvalidPackageDeclaration ties each file's package to its folder; this ties the folder to the module.
     */
    fun packageStem(module: String): String = module.removePrefix("core-").removePrefix("feature-").replace("-", "")

    /** [roots]: the entries directly under `src/<set>/<java|kotlin>/ch/brickinventoryapp`, as `<set>/<name>`. */
    fun packageViolations(module: String, roots: Collection<String>): List<String> =
        roots.filter { it.substringAfterLast('/') != packageStem(module) }
            .map { "$module: src/$it lies outside the package stem ch.brickinventoryapp.${packageStem(module)}" }

    /**
     * Lines of production code a module may hold. Above it a module is several areas or layers in one, and every
     * change rebuilds all of them; it is split along a package that names its own domain (docs/MODULES.md).
     */
    const val MAX_PRODUCTION_LINES: Int = 6000

    /** Modules whose main sources a generator writes (`npm run contract`): their size follows the server's API. */
    val generatedSources: Set<String> = setOf("core-contract")

    /** The lines of Kotlin [source] that hold code: neither blank nor only comment. */
    fun codeLines(source: String): Int {
        var inBlock = false
        return source.lines().count { raw ->
            var line = raw.trim()
            var code = false
            while (line.isNotEmpty()) {
                if (inBlock) {
                    val end = line.indexOf("*/")
                    if (end < 0) break
                    inBlock = false
                    line = line.substring(end + 2).trim()
                } else if (line.startsWith("//")) {
                    break
                } else if (line.startsWith("/*")) {
                    inBlock = true
                    line = line.substring(2)
                } else {
                    code = true
                    break
                }
            }
            code
        }
    }

    /** The violation if [module] holds more than [MAX_PRODUCTION_LINES] lines of code in its main sources. */
    fun sizeViolation(module: String, lines: Int): String? =
        if (module !in generatedSources && lines > MAX_PRODUCTION_LINES) {
            "$module holds $lines lines of production code (allowed: $MAX_PRODUCTION_LINES): split it along a package of its own"
        } else {
            null
        }
}
