package ch.brickinventoryapp.detektrules

import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Rule
import org.jetbrains.kotlin.config.CommonConfigurationKeys
import org.jetbrains.kotlin.cli.common.messages.MessageCollector
import org.jetbrains.kotlin.cli.jvm.compiler.EnvironmentConfigFiles
import org.jetbrains.kotlin.cli.jvm.compiler.KotlinCoreEnvironment
import org.jetbrains.kotlin.com.intellij.openapi.util.Disposer
import org.jetbrains.kotlin.config.CompilerConfiguration
import org.jetbrains.kotlin.psi.KtPsiFactory
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Table tests of the structure rules: each row is a piece of Kotlin and the findings it must give.
 *
 * Counter-checks (each alone, this test red on the named row):
 *   StateWidth without the size check → "eleven properties"; with `forbiddenNames` ignored → "a token field";
 *   body properties not counted → "a stored body property counts".
 *   MoneyAsDouble without `removeSuffix("?")` → "a nullable Double"; without visitTypeAlias → "an alias to Double".
 *   RepositoryArea comparing only the first parameter → "a second area"; generics ignored → "an area behind Lazy".
 *   LoadInComposable with containsMatchIn and without `$` → "a word that only starts like open"; without the @Composable
 *   check → "a dispatcher in a ViewModel". ServiceLocal ignoring `allowed` → "a named exception".
 *   RunCatchingSuspend without the suspend modifier check → "outside a coroutine"; without the builder lambdas → "in a launch".
 *   LogicInModule without the annotation check → "a plain object"; without KtTryExpression → "a try in a provider";
 *   without the coroutine calls → "a launch in the companion".
 *   InjectedDispatchers comparing the whole receiver with "Dispatchers" → "Main.immediate once".
 *   LifecycleCollect matching collectAsState* → "the lifecycle variant".
 *   MutableStateExposed without the private check → "a private backing flow"; without visitParameter →
 *   "a constructor property"; ignoring `allowed` → "a named exception"; locals not skipped → "a local in a flow".
 *   NavControllerInGraph without the file check → "the graph navigates".
 *   RawLog without visitImportDirective → "an imported Log"; without the receiver check on print → "a printer's
 *   own print" (found where none is); without the kotlin.io branch → "a qualified println"; printStackTrace with
 *   arguments counted → "a stack trace into a writer".
 */
class StructureRulesTest {

    private val width = config("StateWidth" to mapOf("className" to "AppUiState", "maxProperties" to 10, "forbiddenNames" to "(?i)token"))

    @Test
    fun `StateWidth keeps the shared state narrow and without a token`() {
        val ten = (1..10).joinToString { "val f$it: Int = 0" }
        table(StateWidth(width),
            "ten properties" to ("data class AppUiState($ten)" to 0),
            "eleven properties" to ("data class AppUiState($ten, val sets: List<Int> = emptyList())" to 1),
            "a stored body property counts" to ("data class AppUiState($ten) { val extra = 1 }" to 1),
            "a computed body property does not" to ("data class AppUiState($ten) { val extra get() = 1 }" to 0),
            "a token field" to ("data class AppUiState(val authToken: String)" to 1),
            "another class is free" to ("data class GalleryUiState($ten, val authToken: String)" to 0),
        )
    }

    @Test
    fun `MoneyAsDouble finds prices and amounts typed as Double`() {
        table(MoneyAsDouble(config("MoneyAsDouble" to mapOf("names" to "(?i)price|amount|value|money"))),
            "a Money price" to ("interface R { fun buy(unitPrice: Money) }" to 0),
            "a Double price" to ("interface R { fun buy(unitPrice: Double) }" to 1),
            "a nullable Double" to ("interface R { fun buy(amount: Double? = null) }" to 1),
            "a constructor property" to ("data class Q(val maxValue: Double)" to 1),
            "a Double that is no money" to ("interface R { fun zoom(factor: Double) }" to 0),
            "an alias to Double" to ("typealias Francs = Double" to 1),
        )
    }

    @Test
    fun `RepositoryArea lets a repository see only its own area`() {
        table(RepositoryArea(config("RepositoryArea" to mapOf("areas" to listOf("StepBindingImpl:DeviceApi")))),
            "its own area" to ("class SetsRepositoryImpl(private val api: SetsApi, store: Store)" to 0),
            "a foreign area" to ("class SetsRepositoryImpl(private val api: AccountApi)" to 1),
            "a second area" to ("class SetsRepositoryImpl(private val api: SetsApi, private val more: PartsApi)" to 1),
            "an area behind Lazy" to ("class SetsRepositoryImpl(private val api: dagger.Lazy<PartsApi>)" to 1),
            "a named exception" to ("class StepBindingImpl(private val api: DeviceApi)" to 0),
            "the exception with another area" to ("class StepBindingImpl(private val api: SetsApi)" to 1),
            "no repository" to ("class Wiring(private val a: SetsApi, private val b: PartsApi)" to 0),
        )
    }

    @Test
    fun `LoadInComposable finds loading in a LaunchedEffect and dispatchers in a composable`() {
        table(LoadInComposable(config("LoadInComposable" to emptyMap())),
            "a load in a LaunchedEffect" to ("@Composable fun S(vm: V) { LaunchedEffect(Unit) { vm.load(1) } }" to 1),
            "a refresh with a suffix" to ("@Composable fun S(vm: V) { LaunchedEffect(k) { vm.refreshWanted() } }" to 1),
            "a bare open" to ("@Composable fun S(vm: V) { LaunchedEffect(u) { vm.open(u, s) } }" to 1),
            "focus and navigation are no loading" to
                ("@Composable fun S(f: F) { LaunchedEffect(Unit) { f.requestFocus(); onLoggedIn() } }" to 0),
            "a word that only starts like open" to ("@Composable fun S() { LaunchedEffect(Unit) { openExtern(c, u) } }" to 0),
            "a dispatcher in a composable" to
                ("@Composable fun S() { val r by produceState(null) { value = withContext(Dispatchers.IO) { 1 } } }" to 1),
            "a dispatcher in a ViewModel" to ("class V { fun f() = scope.launch(Dispatchers.IO) { } }" to 0),
        )
    }

    @Test
    fun `ServiceLocal allows only the named CompositionLocals`() {
        table(ServiceLocal(config("ServiceLocal" to mapOf("allowed" to listOf("LocalSpacing")))),
            "a service in a local" to ("val LocalCrashReports = staticCompositionLocalOf<CrashReports> { None }" to 1),
            "the dynamic factory too" to ("val LocalRules = compositionLocalOf<Rules> { error(\"\") }" to 1),
            "a named exception" to ("val LocalSpacing = staticCompositionLocalOf { Spacing() }" to 0),
            "no local at all" to ("val spacing = Spacing()" to 0),
        )
    }

    @Test
    fun `RunCatchingSuspend finds runCatching where a coroutine could be cancelled`() {
        table(RunCatchingSuspend(config("RunCatchingSuspend" to emptyMap())),
            "in a suspend fun" to ("suspend fun f(api: Api) { runCatching { api.load() } }" to 1),
            "in a launch" to ("fun f(scope: S, api: Api) { scope.launch { runCatching { api.load() } } }" to 1),
            "in a withContext of a plain fun" to ("fun f() = runBlocking { withContext(io) { file.runCatching { readText() } } }" to 1),
            "outside a coroutine" to ("fun f(file: File) = runCatching { file.readText() }" to 0),
            "a plain fun inside a suspend fun" to ("suspend fun f() { fun g() = runCatching { file.readText() } }" to 0),
            "the safe helper" to ("suspend fun f(api: Api) { catchUnlessCancelled { api.load() } }" to 0),
        )
    }

    @Test
    fun `LogicInModule keeps branches, loops and coroutines out of Hilt modules`() {
        table(LogicInModule(config("LogicInModule" to emptyMap())),
            "bindings and plain providers" to
                ("@Module object M { @Provides fun c(p: P): C = C(p).also { f(it) }; @Provides fun d(x: X?) = x ?: D() }" to 0),
            "an if in a provider" to ("@Module object M { @Provides fun c(debug: Boolean) = if (debug) A() else B() }" to 1),
            "a try in a provider" to ("@Module object M { @Provides fun c() = try { A() } catch (e: E) { B() } }" to 1),
            "a loop" to ("@Module object M { @Provides fun c(l: List<A>) { for (a in l) use(a) } }" to 1),
            "a launch in the companion" to
                ("@Module abstract class M { companion object { @Provides fun c(s: S) = C().also { s.launch { } } } }" to 1),
            "a plain object" to ("object Helpers { fun c(d: Boolean) = when (d) { true -> A(); else -> B() } }" to 0),
        )
    }

    @Test
    fun `InjectedDispatchers finds named dispatchers`() {
        table(InjectedDispatchers(config("InjectedDispatchers" to emptyMap())),
            "an injected one" to ("class W(private val io: CoroutineDispatcher) { suspend fun f() = withContext(io) { 1 } }" to 0),
            "a named IO" to ("class W { fun f(s: S) = s.launch(Dispatchers.IO) { } }" to 1),
            "a default parameter" to ("class K(private val d: CoroutineDispatcher = Dispatchers.Default)" to 1),
            "Main.immediate once" to ("val m = kotlinx.coroutines.Dispatchers.Main.immediate" to 1),
        )
    }

    @Test
    fun `LifecycleCollect wants the lifecycle-aware collection`() {
        table(LifecycleCollect(config("LifecycleCollect" to emptyMap())),
            "plain collectAsState" to ("@Composable fun S(f: StateFlow<Int>) { val v by f.collectAsState() }" to 1),
            "with an initial value" to ("@Composable fun S(f: Flow<Int>) { val v by f.collectAsState(initial = 0) }" to 1),
            "the lifecycle variant" to ("@Composable fun S(f: StateFlow<Int>) { val v by f.collectAsStateWithLifecycle() }" to 0),
        )
    }

    @Test
    fun `MutableStateExposed keeps mutable flows private`() {
        table(MutableStateExposed(config("MutableStateExposed" to mapOf("allowed" to listOf("StockGate.open")))),
            "a private backing flow" to ("class V { private val _s = MutableStateFlow(0); val s: StateFlow<Int> = _s }" to 0),
            "an exposed one" to ("class V { val s = MutableStateFlow(0) }" to 1),
            "a typed shared flow" to ("class V { internal val e: MutableSharedFlow<Int> = MutableSharedFlow() }" to 1),
            "a constructor property" to ("internal class Page(val state: MutableStateFlow<Ui>, val scope: CoroutineScope)" to 1),
            "a plain constructor parameter" to ("class Page(state: MutableStateFlow<Ui>)" to 0),
            "a named exception" to ("class StockGate { internal val open = MutableStateFlow(true) }" to 0),
            "a local in a flow" to ("class V { fun f() = channelFlow { val loads = MutableStateFlow(0) } }" to 0),
        )
    }

    @Test
    fun `NavControllerInGraph lets only the graph navigate`() {
        val navigate = "@Composable fun S(navController: NavHostController) { navController.navigate(Detail) }"
        table(NavControllerInGraph(config("NavControllerInGraph" to emptyMap())),
            "a screen with the controller" to (navigate to 2),
            "a screen with a callback" to ("@Composable fun S(onOpen: (String) -> Unit) { onOpen(\"75192-1\") }" to 0),
        )
        tableIn("CollectionGraph.kt", NavControllerInGraph(config("NavControllerInGraph" to emptyMap())),
            "the graph navigates" to (navigate to 0),
        )
    }

    @Test
    fun `RawLog finds every raw way into Logcat`() {
        table(RawLog(config("RawLog" to emptyMap())),
            "an imported Log" to ("import android.util.Log\nfun f() { Log.w(\"t\", \"x\") }" to 1),
            "a qualified Log" to ("fun f() { android.util.Log.i(\"t\", \"x\") }" to 1),
            "System.err" to ("fun f() { System.err.println(\"x\") }" to 1),
            "a bare println" to ("fun f() { println(\"x\") }" to 1),
            "a qualified println" to ("fun f() { kotlin.io.println(\"x\") }" to 1),
            "printStackTrace" to ("fun f(e: Exception) { e.printStackTrace() }" to 1),
            "a stack trace into a writer" to ("fun f(e: Exception, w: java.io.PrintWriter) { e.printStackTrace(w) }" to 0),
            "a printer's own print" to ("fun f(m: PrintManager) { m.print(\"job\", a, b) }" to 0),
            "AppLog" to ("fun f() { AppLog.warn(\"t\", \"x\") }" to 0),
        )
    }

    /** Each row: name → (code, number of findings). */
    private fun table(rule: Rule, vararg rows: Pair<String, Pair<String, Int>>) = tableIn("Probe.kt", rule, *rows)

    /** As [table], with the probe in a file named [file]. */
    private fun tableIn(file: String, rule: Rule, vararg rows: Pair<String, Pair<String, Int>>) {
        val wrong = rows.mapNotNull { (name, row) ->
            val (code, expected) = row
            rule.clearFindings()
            rule.visitFile(psi.createFile(file, code))
            val found = rule.findings.map { it.message }
            if (found.size == expected) null else "$name: expected $expected, found $found"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** The rule set's configuration as detekt hands it over: one sub-configuration per rule. */
    private fun config(vararg rules: Pair<String, Map<String, Any>>): Config =
        MapConfig(rules.associate { (id, values) -> id to (values + ("active" to true)) })

    private class MapConfig(private val values: Map<String, Any>) : Config {
        @Suppress("UNCHECKED_CAST")
        override fun subConfig(key: String): Config = MapConfig(values[key] as? Map<String, Any> ?: emptyMap())

        @Suppress("UNCHECKED_CAST")
        override fun <T : Any> valueOrDefault(key: String, default: T): T = values[key] as? T ?: default

        @Suppress("UNCHECKED_CAST")
        override fun <T : Any> valueOrNull(key: String): T? = values[key] as? T
    }

    private companion object {
        val psi: KtPsiFactory by lazy {
            val configuration = CompilerConfiguration().apply { put(CommonConfigurationKeys.MESSAGE_COLLECTOR_KEY, MessageCollector.NONE) }
            val environment = KotlinCoreEnvironment.createForProduction(
                Disposer.newDisposable(), configuration, EnvironmentConfigFiles.JVM_CONFIG_FILES)
            KtPsiFactory(environment.project, markGenerated = false)
        }
    }
}
