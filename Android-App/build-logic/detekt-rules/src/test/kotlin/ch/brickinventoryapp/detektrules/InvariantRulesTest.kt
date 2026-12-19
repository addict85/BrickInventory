package ch.brickinventoryapp.detektrules

import org.junit.Test

/**
 * Table tests of the rules that hold INVARIANTEN.md's former review checks: each row is a piece of Kotlin and the
 * findings it must give.
 *
 * Counter-checks (each alone, this test red on the named row):
 *   StableModelValues without the isVar branch → "a var in the constructor"; matching `.**` entries by equality →
 *   "a class in a stable package"; without the nested-class prefix → "a nested class of a stable type"; without
 *   the factory check → "a mutable list without a type"; without the companion skip → "a companion's cache".
 *   CameraFocus without drop(1) → "one listener" (reported); without lambdaOf → "a timed focus" (not reported);
 *   without the factory check → "the helper outside the factory"; without the chain check → "an action that lets go".
 *   CameraBinding without inTry → "a bind without try"; inTry accepting the catch → "a bind in the catch";
 *   without the argument count → "single use cases"; without the future's get() → "the future outside the try".
 *   KeyedLazyItems without the keyed check → "a list without keys"; without owningList → "a nested list" (the inner
 *   item counted for the outer list); the positional argument ignored → "a positional key".
 *   ViewModelInRoute without the Route check → "a route"; without the NavGraphBuilder check → "a destination";
 *   without the NavBackStackEntry check → "a part of a destination"; ignoring `allowed` → "a named exception".
 */
class InvariantRulesTest {

    private val stable = config("StableModelValues" to mapOf("entries" to listOf("ch.app.domain.**", "ch.app.ui.Load<*>", "java.io.File")))

    @Test
    fun `StableModelValues keeps the types declared stable immutable`() {
        table(StableModelValues(stable),
            "a class in a stable package" to ("package ch.app.domain\ndata class S(val n: String, var count: Int)" to 1),
            "a var in the constructor" to ("package ch.app.domain\ndata class S(var n: String)" to 1),
            "a mutable list" to ("package ch.app.domain\ndata class S(val rows: MutableList<String>)" to 1),
            "an array" to ("package ch.app.domain\nclass S(val bytes: ByteArray)" to 1),
            "a mutable list without a type" to ("package ch.app.domain\nclass S { val rows = mutableListOf<String>() }" to 1),
            "a stored var in the body" to ("package ch.app.domain\nclass S { var seen = false }" to 1),
            "read-only types" to ("package ch.app.domain\ndata class S(val rows: List<String>, val at: Instant?)" to 0),
            "a computed property" to ("package ch.app.domain\nclass S(val n: Int) { val twice: Int get() = 2 * n }" to 0),
            "a companion's cache" to ("package ch.app.domain\nclass S { companion object { val cache = mutableMapOf<String, S>() } }" to 0),
            "a nested class of a stable type" to ("package ch.app.ui\nsealed interface Load<out T> { class Done(var v: Int) : Load<Int> }" to 1),
            "a package not declared stable" to ("package ch.app.data\ndata class S(var n: String)" to 0),
            "a sibling package of the same prefix" to ("package ch.app.domainx\ndata class S(var n: String)" to 0),
        )
    }

    @Test
    fun `CameraFocus allows one touch listener from the factory`() {
        val helper = """
            fun tapToFocus(v: PreviewView, control: () -> CameraControl?) {
                v.setOnTouchListener { _, ev ->
                    val action = FocusMeteringAction.Builder(p, FocusMeteringAction.FLAG_AF)
                        .disableAutoCancel()
                        .build()
                    runCatching { control()?.startFocusAndMetering(action) }
                    true
                }
            }
        """.trimIndent()
        table(CameraFocus(config("CameraFocus" to emptyMap())),
            "one listener" to (helper to 0),
            "a second listener" to ("$helper\nfun other(v: View) { v.setOnTouchListener { _, _ -> true } }" to 1),
            "a timed focus" to ("suspend fun f(c: CameraControl) { while (true) { c.startFocusAndMetering(a); delay(2000) } }" to 1),
            "an action that lets go" to ("fun a(p: MeteringPoint) = FocusMeteringAction.Builder(p).addPoint(p, FLAG_AE).build()" to 1),
            "the helper inside the factory" to ("@Composable fun S() { AndroidView(factory = { c -> val v = cameraPreview(c); tapToFocus(v) { null }; v }) }" to 0),
            "the helper outside the factory" to ("@Composable fun S(v: PreviewView) { tapToFocus(v) { null } }" to 1),
        )
    }

    @Test
    fun `CameraBinding binds inside a try, as one session, analysing YUV`() {
        val bind = { body: String -> "fun b(ctx: Context) { val future = ProcessCameraProvider.getInstance(ctx)\nfuture.addListener({ $body }, e) }" }
        table(CameraBinding(config("CameraBinding" to emptyMap())),
            "all inside the try" to (bind("try { val p = future.get(); p.unbindAll(); p.bindToLifecycle(o, s, session) } catch (_: Exception) { }") to 0),
            "the future outside the try" to (bind("val p = future.get(); try { p.unbindAll(); p.bindToLifecycle(o, s, session) } catch (_: Exception) { }") to 1),
            "a bind without try" to (bind("try { val p = future.get() } catch (_: Exception) { }\nprovider.bindToLifecycle(o, s, session)") to 1),
            "a bind in the catch" to (bind("try { future.get() } catch (_: Exception) { provider.unbindAll() }") to 1),
            "single use cases" to (bind("try { future.get().bindToLifecycle(o, s, preview, analysis) } catch (_: Exception) { }") to 1),
            "a YUV analysis" to ("val a = ImageAnalysis.Builder().setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888).build()" to 0),
            "an RGBA analysis" to ("val a = ImageAnalysis.Builder().setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888).build()" to 1),
            "a session with autofocus" to ("val s = SessionConfig.Builder(p, a).camera2Interop { setCaptureRequestOption(K, CONTROL_AF_MODE_CONTINUOUS_PICTURE) }.build()" to 0),
            "a session without autofocus" to ("val s = SessionConfig.Builder(p, a).build()" to 1),
        )
    }

    @Test
    fun `KeyedLazyItems wants a key on single items beside keyed ones`() {
        table(KeyedLazyItems(config("KeyedLazyItems" to emptyMap())),
            "a header without key" to ("@Composable fun L(r: List<R>) { LazyColumn { item { Header() }; items(r, key = { it.id }) { Row(it) } } }" to 1),
            "a header with key" to ("@Composable fun L(r: List<R>) { LazyColumn { item(key = \"head\") { Header() }; items(r, key = { it.id }) { Row(it) } } }" to 0),
            "a positional key" to ("@Composable fun L(r: List<R>) { LazyColumn { item(\"head\") { Header() }; items(r, key = { it.id }) { Row(it) } } }" to 0),
            "a list without keys" to ("@Composable fun L(r: List<R>) { LazyColumn { item { Header() }; items(r) { Row(it) } } }" to 0),
            "a nested list" to ("@Composable fun L(r: List<R>) { LazyColumn { items(r, key = { it.id }) { LazyRow { item { Chip() } } } } }" to 0),
            "a sticky header in a grid" to ("@Composable fun G(r: List<R>) { LazyVerticalGrid(c) { stickyHeader { H() }; itemsIndexed(r, key = { _, x -> x.id }) { _, x -> C(x) } } }" to 1),
            "an extension of the scope" to ("fun LazyListScope.section(r: List<R>) { item { Header() }; items(r, key = { it.id }) { Row(it) } }" to 1),
        )
    }

    @Test
    fun `ViewModelInRoute lets only routes and destinations fetch ViewModels`() {
        table(ViewModelInRoute(config("ViewModelInRoute" to mapOf("allowed" to listOf("Legacy")))),
            "a route" to ("@Composable fun PartsRoute(vm: PartsViewModel = hiltViewModel()) { PartsScreen(vm.state) }" to 0),
            "a screen" to ("@Composable fun PartsScreen() { val vm: PartsViewModel = hiltViewModel() }" to 1),
            "a plain viewModel()" to ("@Composable fun Panel() { val vm = viewModel<PanelViewModel>() }" to 1),
            "a destination" to ("fun NavGraphBuilder.more() { composable<More> { val vm: MoreViewModel = hiltViewModel() } }" to 0),
            "a part of a destination" to ("@Composable fun setEntry(entry: NavBackStackEntry) { val vm: E = hiltViewModel(entry) }" to 0),
            "a named exception" to ("@Composable fun Legacy() { val vm: L = hiltViewModel() }" to 0),
        )
        tableIn("PartsGraph.kt", ViewModelInRoute(config("ViewModelInRoute" to emptyMap())),
            "the graph" to ("@Composable fun Entry() { val vm: P = hiltViewModel() }" to 0),
        )
    }
}
