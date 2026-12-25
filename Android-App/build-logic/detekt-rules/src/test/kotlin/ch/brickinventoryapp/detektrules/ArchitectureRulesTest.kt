package ch.brickinventoryapp.detektrules

import org.junit.Test

/**
 * Table tests of the architecture rules: each row is a piece of Kotlin and the findings it must give.
 *
 * Counter-checks (each alone, this test red on the named row):
 *   OneJson without visitReferenceExpression → "BrickJson named directly"; without the import check →
 *   "an import is no use".
 *   InjectDefaults only on the primary constructor → "a secondary @Inject constructor"; without the annotation
 *   check → "a constructor Hilt does not call".
 *   OutcomeWhenElse without removeSuffix("<*>") → "a star projection"; reporting every else → "a when over a sealed
 *   class of its own".
 *   ViewModelParameter without the Route check → "a route"; ignoring `allowed` → "a named exception"; without
 *   removeSuffix("?") → "a nullable ViewModel".
 *   BackHandlerWithoutDeviceTest ignoring `allowed` → "the named file"; without PredictiveBackHandler → "predictive";
 *   comparing the whole path → "the named file by its path".
 *
 * Counter-checks (planned, verify in test phase):
 *   A  PackageFollowsModule without `declared == stem ||` → red „the module's own stem“
 *   B  startsWith("$stem.") as startsWith(stem) → red „a stem that only begins alike“
 *   C  packageStem without replace("-", "") → red „a hyphenated module“
 *   D  moduleOf on the first instead of the last `src` → red „a module below a folder named src“
 */
class ArchitectureRulesTest {

    @Test
    fun `OneJson keeps one injected Json configuration`() {
        table(OneJson(config("OneJson" to emptyMap())),
            "a second configuration" to ("private val JSON = Json { ignoreUnknownKeys = true }" to 1),
            "fully qualified" to ("val j = kotlinx.serialization.json.Json { }" to 1),
            "the injected Json" to ("class S(private val json: Json) { fun r(s: String) = json.parseToJsonElement(s) }" to 0),
            "BrickJson named directly" to ("class S(private val json: Json = BrickJson)" to 1),
            "an import is no use" to ("import ch.brickinventoryapp.model.json.BrickJson\nclass S" to 0),
        )
    }

    @Test
    fun `InjectDefaults finds default values Hilt never uses`() {
        table(InjectDefaults(config("InjectDefaults" to emptyMap())),
            "a default in the primary constructor" to
                ("class T @Inject constructor(private val lock: DeviceLock = DeviceLock { false })" to 1),
            "two defaults" to ("class T @Inject constructor(a: A = A(), b: B, c: C = C())" to 2),
            "no default" to ("class T @Inject constructor(private val lock: DeviceLock)" to 0),
            "a secondary @Inject constructor" to
                ("class T(val p: P) { @Inject constructor(c: Context, n: Int = 3) : this(P(c, n)) }" to 1),
            "a constructor Hilt does not call" to ("class T(private val clock: () -> Long = System::currentTimeMillis)" to 0),
        )
    }

    @Test
    fun `OutcomeWhenElse forbids else over Outcome`() {
        table(OutcomeWhenElse(config("OutcomeWhenElse" to emptyMap())),
            "both variants" to ("fun f(o: Outcome<Int>) = when (o) { is Outcome.Success -> 1; is Outcome.Failure -> 0 }" to 0),
            "else after one variant" to ("fun f(o: Outcome<Int>) = when (o) { is Outcome.Success -> 1; else -> 0 }" to 1),
            "a star projection" to ("fun f(o: Outcome<Int>) = when (o) { is Outcome.Success<*> -> 1; else -> 0 }" to 1),
            "a when over a sealed class of its own" to ("fun f(l: Load) = when (l) { is Load.Ready -> 1; else -> 0 }" to 0),
            "a failure's own kinds" to ("fun f(o: Outcome.Failure) = when (o) { is Outcome.Failure.Rejected -> 1; else -> 0 }" to 0),
        )
    }

    @Test
    fun `ViewModelParameter lets only a route take a ViewModel`() {
        val rule = ViewModelParameter(config("ViewModelParameter" to mapOf("allowed" to listOf("Shell"))))
        table(rule,
            "a route" to ("@Composable fun GalleryRoute(vm: GalleryViewModel) {}" to 0),
            "a screen" to ("@Composable fun GalleryScreen(vm: GalleryViewModel, images: ImageLoader) {}" to 1),
            "a nullable ViewModel" to ("@Composable fun Frame(vm: EntryViewModel?) {}" to 1),
            "no composable" to ("fun bind(vm: GalleryViewModel) {}" to 0),
            "a named exception" to ("@Composable fun Shell(app: AppViewModel) {}" to 0),
        )
    }

    @Test
    fun `BackHandlerWithoutDeviceTest names every own back handler`() {
        val rule = BackHandlerWithoutDeviceTest(config("BackHandlerWithoutDeviceTest" to
            mapOf("allowed" to listOf("ListAndDetail.kt:BackGestureOnTheDeviceTest"))))
        tableIn("ListAndDetail.kt", rule,
            "the named file" to ("@Composable fun L() { BackHandler(enabled = true) { } }" to 0))
        tableIn("/src/core-ui/ListAndDetail.kt", rule,
            "the named file by its path" to ("@Composable fun L() { BackHandler(enabled = true) { } }" to 0))
        tableIn("Other.kt", rule,
            "another file" to ("@Composable fun L() { BackHandler { } }" to 1),
            "predictive" to ("@Composable fun L() { PredictiveBackHandler { } }" to 1),
        )
    }

    @Test
    fun `PackageFollowsModule keeps each file under its module's package stem`() {
        val rule = PackageFollowsModule(config("PackageFollowsModule" to emptyMap()))
        tableIn("/repo/Android-App/feature-parts/src/main/java/ch/brickinventoryapp/parts/ui/PartsScreen.kt", rule,
            "the module's own stem" to ("package ch.brickinventoryapp.parts\nclass A" to 0),
            "below the stem" to ("package ch.brickinventoryapp.parts.ui.screens\nclass A" to 0),
            "another module's stem" to ("package ch.brickinventoryapp.collection.ui\nclass A" to 1),
            "a stem that only begins alike" to ("package ch.brickinventoryapp.partsextra\nclass A" to 1),
            "no package" to ("class A" to 1),
        )
        tableIn("/repo/Android-App/core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/ClientTest.kt", rule,
            "a hyphenated module" to ("package ch.brickinventoryapp.dataremote.client\nclass A" to 0),
        )
        tableIn("/home/src/Android-App/core-ui-shell/src/main/java/ch/brickinventoryapp/uishell/auth/StepLock.kt", rule,
            "a module below a folder named src" to ("package ch.brickinventoryapp.uishell.auth\nclass A" to 0),
        )
        tableIn("Loose.kt", rule,
            "a file outside any module" to ("package anything\nclass A" to 0),
        )
    }
}
