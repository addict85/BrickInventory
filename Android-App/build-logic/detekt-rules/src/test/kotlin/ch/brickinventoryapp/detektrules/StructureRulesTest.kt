package ch.brickinventoryapp.detektrules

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
 *   RunCatchingSuspend without the suspend modifier check → "outside a coroutine"; without the builder lambdas → "in a launch";
 *   without the Flow operators → "in a flow operator of a plain fun"; without the suspend type check → "in a suspend lambda".
 *   LogicInModule without the annotation check → "a plain object"; without KtTryExpression → "a try in a provider";
 *   without the coroutine calls → "a launch in the companion".
 *   InjectedDispatchers comparing the whole receiver with "Dispatchers" → "Main.immediate once".
 *   SystemTime without visitCallableReferenceExpression → "a reference as default"; comparing the whole receiver
 *   with "System" → "a qualified call"; matching the member alone → "another class's now".
 *   AlertDialogSurface accepting any argument → "without a container".
 *   RememberedResource without the name check in the effect → "an effect for the other one" (the executor leaked).
 *   LifecycleCollect matching collectAsState* → "the lifecycle variant".
 *   EagerSharing (planned, verify in test phase) without visitImportDirective → "an imported Eagerly"; matching any
 *   SharingStarted member → "while subscribed".
 *   MutableStateExposed without the private check → "a private backing flow"; without visitParameter →
 *   "a constructor property"; ignoring `allowed` → "a named exception"; locals not skipped → "a local in a flow".
 *   NavControllerInGraph without the file check → "the graph navigates".
 *   OwnMessageHost matching by suffix (`endsWith("SnackbarHostState")`) → "a host of another name".
 *   RawLog without visitImportDirective → "an imported Log"; without the receiver check on print → "a printer's
 *   own print" (found where none is); without the kotlin.io branch → "a qualified println"; printStackTrace with
 *   arguments counted → "a stack trace into a writer".
 *   ClickSemantics without the import check → "Glance's clickable"; without the onLongClick branch →
 *   "a long press without its label"; counting positional arguments → "role only by position".
 *   ComposeRuleWithChecks without the v2 package → "the plain v2 rule"; without visitCallExpression → "muting a finding".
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
            "in a flow operator of a plain fun" to ("fun f(rows: Flow<Int>) = rows.mapLatest { runCatching { api.load(it) } }" to 1),
            "in a suspend lambda" to ("val load: suspend () -> Unit = { runCatching { api.load() } }" to 1),
            "in a plain lambda" to ("val load: () -> Unit = { runCatching { file.readText() } }" to 0),
            "a list's map stays free" to ("fun f(rows: List<String>) = rows.map { runCatching { it.toInt() } }" to 0),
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
    fun `SystemTime finds direct reads of the system clocks`() {
        table(SystemTime(config("SystemTime" to emptyMap())),
            "an injected clock" to ("class W(private val clock: Clock) { fun f() = clock.now() }" to 0),
            "a direct call" to ("fun f() = System.currentTimeMillis() + 1" to 1),
            "a reference as default" to ("class K(private val now: () -> Long = System::currentTimeMillis)" to 1),
            "a qualified call" to ("val t = java.lang.System.currentTimeMillis()" to 1),
            "the monotonic one" to ("fun f() = android.os.SystemClock.elapsedRealtime()" to 1),
            "another class's now" to ("fun f(c: Other) = c.currentTimeMillis()" to 0),
            "the seam" to ("class K(private val now: () -> Long = Clock.System::now)" to 0),
        )
    }

    @Test
    fun `AlertDialogSurface wants the window surface`() {
        table(AlertDialogSurface(config("AlertDialogSurface" to emptyMap())),
            "on the window surface" to ("@Composable fun D() { AlertDialog(onDismissRequest = {}, containerColor = windowSurface()) }" to 0),
            "without a container" to ("@Composable fun D() { AlertDialog(onDismissRequest = {}, modifier = Modifier) }" to 1),
            "another dialog" to ("@Composable fun D() { BasicAlertDialog(onDismissRequest = {}) {} }" to 0),
        )
    }

    @Test
    fun `RememberedResource wants the remembered executor closed`() {
        val rule = RememberedResource(config("RememberedResource" to emptyMap()))
        val closed = "DisposableEffect(Unit) { onDispose { executor.shutdown(); scanner.close() } }"
        table(rule,
            "both closed" to ("@Composable fun S() { val executor = remember { Executors.newSingleThreadExecutor() }\n" +
                "val scanner = remember { BarcodeScanning.getClient(o) }\n$closed }" to 0),
            "never closed" to ("@Composable fun S() { val executor = remember { Executors.newSingleThreadExecutor() } }" to 1),
            "an effect for the other one" to ("@Composable fun S() { val executor = remember { Executors.newFixedThreadPool(2) }\n" +
                "val scanner = remember { TextRecognition.getClient(o) }\nDisposableEffect(Unit) { onDispose { scanner.close() } } }" to 1),
            "plain state" to ("@Composable fun S() { val n = remember { mutableStateOf(0) } }" to 0),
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
    fun `EagerSharing wants flows shared while subscribed`() {
        table(EagerSharing(config("EagerSharing" to emptyMap())),
            "eagerly" to ("class V : ViewModel() { val s = f.stateIn(viewModelScope, SharingStarted.Eagerly, 0) }" to 1),
            "an imported Eagerly" to ("import kotlinx.coroutines.flow.SharingStarted.Companion.Eagerly\nval s = f.stateIn(scope, Eagerly, 0)" to 1),
            "while subscribed" to ("class V : ViewModel() { val s = f.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), 0) }" to 0),
            "the shared constant" to ("class V : ViewModel() { val s = f.stateIn(viewModelScope, WHILE_SHOWN, 0) }" to 0),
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

    @Test
    fun `OwnMessageHost finds a screen's own snackbar host`() {
        table(OwnMessageHost(config("OwnMessageHost" to emptyMap())),
            "a remembered host" to ("@Composable fun S() { val m = remember { SnackbarHostState() } }" to 1),
            "a qualified host" to ("fun f() = androidx.compose.material3.SnackbarHostState()" to 1),
            "the app's host" to ("@Composable fun S() { val m = rememberMessages() }" to 0),
            "a host passed in" to ("@Composable fun S(m: SnackbarHostState) { MessageHost(m) }" to 0),
            "a host of another name" to ("fun f() = PagerSnackbarHostState()" to 0),
        )
    }

    @Test
    fun `ClickSemantics wants role and label on every Compose clickable`() {
        val compose = "import androidx.compose.foundation.clickable\nimport androidx.compose.foundation.combinedClickable\n"
        table(ClickSemantics(config("ClickSemantics" to emptyMap())),
            "role and label" to ("${compose}val m = Modifier.clickable(role = Role.Button, onClickLabel = \"x\") {}" to 0),
            "no label" to ("${compose}val m = Modifier.clickable(role = Role.Button) {}" to 1),
            "no role" to ("${compose}val m = Modifier.clickable(onClickLabel = \"x\", onClick = {})" to 1),
            "nothing" to ("${compose}val m = Modifier.clickable { }" to 1),
            "role only by position" to ("${compose}val m = Modifier.clickable(true, \"x\", Role.Button) {}" to 1),
            "a long press without its label" to
                ("${compose}val m = Modifier.combinedClickable(role = Role.Button, onClickLabel = \"x\", onLongClick = {}) {}" to 1),
            "a long press with its label" to ("${compose}val m = Modifier.combinedClickable(role = Role.Button, " +
                "onClickLabel = \"x\", onLongClick = {}, onLongClickLabel = \"y\") {}" to 0),
            "a star import" to ("import androidx.compose.foundation.*\nval m = Modifier.clickable { }" to 1),
            "Glance's clickable" to ("import androidx.glance.action.clickable\nval m = GlanceModifier.clickable(action)" to 0),
        )
    }

    @Test
    fun `ComposeRuleWithChecks keeps the accessibility checks on in screen tests`() {
        table(ComposeRuleWithChecks(config("ComposeRuleWithChecks" to emptyMap())),
            "the fixture's rule" to ("import ch.brickinventoryapp.ui.testing.createComposeRule\nval c = createComposeRule()" to 0),
            "the plain v2 rule" to ("import androidx.compose.ui.test.junit4.v2.createComposeRule" to 1),
            "the plain activity rule" to ("import androidx.compose.ui.test.junit4.createAndroidComposeRule" to 1),
            "muting a finding" to ("val v = validator.setSuppressingResultMatcher(m)" to 1),
            "switching it off" to ("fun f() = compose.disableAccessibilityChecks()" to 1),
            "another rule from the package" to ("import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule" to 0),
        )
    }
}
