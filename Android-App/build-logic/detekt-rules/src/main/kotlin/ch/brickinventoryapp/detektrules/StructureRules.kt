package ch.brickinventoryapp.detektrules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.RuleSet
import io.gitlab.arturbosch.detekt.api.RuleSetProvider
import io.gitlab.arturbosch.detekt.api.Severity
import io.gitlab.arturbosch.detekt.api.config
import org.jetbrains.kotlin.lexer.KtTokens
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtCallableReferenceExpression
import org.jetbrains.kotlin.psi.KtClass
import org.jetbrains.kotlin.psi.KtClassOrObject
import org.jetbrains.kotlin.psi.KtDotQualifiedExpression
import org.jetbrains.kotlin.psi.KtElement
import org.jetbrains.kotlin.psi.KtExpression
import org.jetbrains.kotlin.psi.KtIfExpression
import org.jetbrains.kotlin.psi.KtImportDirective
import org.jetbrains.kotlin.psi.KtLambdaExpression
import org.jetbrains.kotlin.psi.KtLoopExpression
import org.jetbrains.kotlin.psi.KtNameReferenceExpression
import org.jetbrains.kotlin.psi.KtNamedFunction
import org.jetbrains.kotlin.psi.KtParameter
import org.jetbrains.kotlin.psi.KtProperty
import org.jetbrains.kotlin.psi.KtTryExpression
import org.jetbrains.kotlin.psi.KtTypeAlias
import org.jetbrains.kotlin.psi.KtWhenExpression
import org.jetbrains.kotlin.psi.psiUtil.collectDescendantsOfType
import org.jetbrains.kotlin.psi.psiUtil.getStrictParentOfType

/** The project's structure rules; config/detekt/detekt.yml and the module files switch them on. */
public class BrickInventoryRules : RuleSetProvider {
    override val ruleSetId: String = "brickinventory"

    override fun instance(config: Config): RuleSet =
        RuleSet(ruleSetId, listOf(StateWidth(config), MoneyAsDouble(config), RepositoryArea(config),
            LoadInComposable(config), ServiceLocal(config), RunCatchingSuspend(config), LogicInModule(config),
            InjectedDispatchers(config), SystemTime(config), AlertDialogSurface(config), RememberedResource(config),
            LifecycleCollect(config), EagerSharing(config), MutableStateExposed(config), NavControllerInGraph(config),
            RawLog(config), OwnMessageHost(config), ClickSemantics(config),
            ComposeRuleWithChecks(config))
            + architectureRules(config) + invariantRules(config) + commentRules(config))
}

/**
 * The shared UI state is read by every screen, so each field recomposes all of them: it has a fixed
 * width, and the token stays with the interceptor instead of being exposed to every screen.
 */
public class StateWidth(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "The shared UI state keeps its width and carries no token.", Debt.FIVE_MINS)

    private val className: String by config("AppUiState")
    private val maxProperties: Int by config(10)
    private val forbiddenNames: String by config("(?i)token")

    override fun visitClass(klass: KtClass) {
        super.visitClass(klass)
        if (klass.name != className) return
        // Constructor properties and body properties with a backing field; a computed getter holds nothing.
        val names = klass.primaryConstructorParameters.filter { it.hasValOrVar() }.mapNotNull { it.name } +
            klass.getProperties().filter { it.hasInitializer() || it.hasDelegate() }.mapNotNull { it.name }
        if (names.size > maxProperties) {
            report(CodeSmell(issue, Entity.atName(klass),
                "$className has ${names.size} properties (allowed: $maxProperties); a field only some screens " +
                    "read belongs in their own state."))
        }
        val forbidden = Regex(forbiddenNames)
        for (name in names.filter { forbidden.containsMatchIn(it) }) {
            report(CodeSmell(issue, Entity.atName(klass), "$className.$name: this value does not belong in the shared state."))
        }
    }
}

/**
 * Prices and amounts cross into the data layer as Money: a Double rounds on the way (0.1 + 0.2)
 * and lets a screen hand over a chart value as a price. An alias to Double would hide one.
 */
public class MoneyAsDouble(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "Prices and amounts are Money, not Double.", Debt.FIVE_MINS)

    private val names: String by config("(?i)price|amount|value|money")

    override fun visitParameter(parameter: KtParameter) {
        super.visitParameter(parameter)
        val name = parameter.name ?: return
        if (isDouble(parameter.typeReference?.text) && Regex(names).containsMatchIn(name)) {
            report(CodeSmell(issue, Entity.atName(parameter), "$name: Double; pass prices and amounts as Money."))
        }
    }

    override fun visitTypeAlias(typeAlias: KtTypeAlias) {
        super.visitTypeAlias(typeAlias)
        if (isDouble(typeAlias.getTypeReference()?.text)) {
            report(CodeSmell(issue, Entity.atName(typeAlias), "typealias ${typeAlias.name} = Double hides a Double from this rule."))
        }
    }

    private fun isDouble(type: String?) = type?.removeSuffix("?")?.trim() in setOf("Double", "kotlin.Double")
}

/**
 * Every repository sees only its own area of the server interface: `XRepositoryImpl` takes `XApi`,
 * and [areas] names the exceptions. A second area in the constructor would be a second path to
 * another area's addresses.
 */
public class RepositoryArea(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "A repository sees only its own area of the server interface.", Debt.FIVE_MINS)

    /** `Class:Area` for classes whose area is not named after them. */
    private val areas: List<String> by config(emptyList())

    override fun visitClass(klass: KtClass) {
        super.visitClass(klass)
        val name = klass.name ?: return
        val named = areas.associate { it.substringBefore(':').trim() to it.substringAfter(':').trim() }
        val own = named[name] ?: name.takeIf { it.endsWith(SUFFIX) }?.let { it.removeSuffix(SUFFIX) + "Api" } ?: return
        for (parameter in klass.primaryConstructorParameters) {
            val seen = AREA.findAll(parameter.typeReference?.text.orEmpty()).map { it.value }.filter { it != own }
            for (area in seen) {
                report(CodeSmell(issue, Entity.atName(parameter), "$name sees $area; it sees only its own area $own."))
            }
        }
    }

    private companion object {
        const val SUFFIX = "RepositoryImpl"
        val AREA = Regex("""\b\w+Api\b""")
    }
}

/**
 * A screen loads in its ViewModel, while someone observes the state (INVARIANTEN.md, „Bildschirme sind
 * zustandslos“): a LaunchedEffect that loads runs again after every recreation and is invisible to tests
 * without Compose, and a dispatcher in a composable moves work the ViewModel owns into the UI.
 */
public class LoadInComposable(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "Load in the ViewModel, not in a LaunchedEffect or on a dispatcher in a composable.", Debt.TWENTY_MINS)

    /** Calls in a LaunchedEffect that load: `load…`, `refresh…`, `fetch…`, `reload…` and a bare `open`. */
    private val loading: String by config("""^((load|refresh|fetch|reload)([A-Z]\w*)?|open)$""")

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text != "LaunchedEffect") return
        val pattern = Regex(loading)
        // valueArguments include the trailing lambda.
        val body = expression.valueArguments.mapNotNull { it.getArgumentExpression() as? KtLambdaExpression }
        for (call in body.flatMap { it.collectDescendantsOfType<KtCallExpression>() }) {
            val name = call.calleeExpression?.text ?: continue
            if (pattern.matches(name)) {
                report(CodeSmell(issue, Entity.from(call),
                    "$name() in a LaunchedEffect: load in the ViewModel when the state is observed (stateIn WHILE_SHOWN)."))
            }
        }
    }

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        if (expression.receiverExpression.text.substringAfterLast('.') != "Dispatchers") return
        if (expression.getStrictParentOfType<KtDotQualifiedExpression>()?.receiverExpression == expression) return
        val function = expression.getStrictParentOfType<KtNamedFunction>() ?: return
        if (function.annotationEntries.none { it.shortName?.asString() == "Composable" }) return
        report(CodeSmell(issue, Entity.from(expression),
            "${expression.text} in the composable ${function.name}: the ViewModel chooses the dispatcher."))
    }
}

/**
 * CompositionLocals are for what every composable may read implicitly: theme, layout, platform. A service in
 * a local is a hidden parameter: screens cannot be shown without it, and tests forget to provide it.
 * [allowed] names the exceptions, each with its reason in detekt.yml.
 */
public class ServiceLocal(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "CompositionLocals only for theme and layout; services are parameters or ViewModels.", Debt.TWENTY_MINS)

    private val allowed: List<String> by config(emptyList())

    override fun visitProperty(property: KtProperty) {
        super.visitProperty(property)
        val created = property.initializer as? KtCallExpression ?: return
        val factory = created.calleeExpression?.text ?: return
        if (factory !in FACTORIES) return
        val name = property.name ?: return
        if (name in allowed) return
        report(CodeSmell(issue, Entity.atName(property),
            "$name: a CompositionLocal for a service; pass it as a parameter or through a ViewModel, " +
                "or name it under ServiceLocal.allowed with its reason."))
    }

    private companion object {
        val FACTORIES = setOf("compositionLocalOf", "staticCompositionLocalOf", "compositionLocalWithComputedDefaultOf")
    }
}

/**
 * runCatching also catches the CancellationException of a cancelled coroutine: the call then goes on as an
 * ordinary error and keeps a dead scope busy. In a coroutine catchUnlessCancelled is the way. Without type
 * resolution the rule takes a suspend function or a coroutine builder's lambda around it as the sign that
 * the block calls something that suspends.
 */
public class RunCatchingSuspend(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "No runCatching around suspend calls; use catchUnlessCancelled.", Debt.FIVE_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text != "runCatching") return
        val block = expression.lambdaArguments.firstOrNull()?.getLambdaExpression() ?: return
        if (block.collectDescendantsOfType<KtCallExpression>().isEmpty()) return
        val context = suspendContext(expression) ?: return
        report(CodeSmell(issue, Entity.from(expression),
            "runCatching in $context also swallows the coroutine's cancellation; use catchUnlessCancelled."))
    }

    /** The suspend function or coroutine builder the call runs in, or null outside of one. */
    private fun suspendContext(expression: KtCallExpression): String? {
        var parent = expression.parent
        while (parent != null) {
            if (parent is KtNamedFunction) {
                return if (parent.hasModifier(KtTokens.SUSPEND_KEYWORD)) "suspend fun ${parent.name}" else null
            }
            if (parent is KtLambdaExpression) {
                val builder = parent.getStrictParentOfType<KtCallExpression>()?.calleeExpression?.text
                if (builder in BUILDERS) return "$builder { }"
                // A lambda stored as a suspend function type runs in a coroutine as well.
                val holder = parent.parent as? KtProperty
                if (holder?.initializer == parent && holder.typeReference?.text?.trimStart()?.startsWith("suspend") == true) {
                    return "the suspend lambda ${holder.name}"
                }
            }
            parent = parent.parent
        }
        return null
    }

    private companion object {
        // Coroutine builders and the Flow operators whose lambda suspends; names the collections share (map,
        // filter, onEach) stay out, since without types the rule cannot tell a Flow from a List.
        val BUILDERS = setOf("launch", "async", "withContext", "runBlocking", "runTest", "coroutineScope", "supervisorScope",
            "withTimeout", "withTimeoutOrNull", "flow", "channelFlow", "callbackFlow", "LaunchedEffect", "produceState",
            "collect", "collectLatest", "collectIndexed", "mapLatest", "flatMapLatest", "transformLatest", "transform",
            "onStart", "onCompletion", "onSubscription", "retryWhen", "combine", "produce", "repeatOnLifecycle",
            "suspendCancellableCoroutine", "suspendCoroutine")
    }
}

/**
 * A Hilt module is read as a list of what the graph holds; a branch, loop or coroutine there runs only when
 * Hilt builds the graph, which no unit test does. Such logic goes into a class or function beside it
 * (data/cache/PreviewCacheInterceptor, dataremote/client/ServerClient) where a test can call it.
 */
public class LogicInModule(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "A @Module only provides and binds; logic belongs in a class a test can build.", Debt.TWENTY_MINS)

    override fun visitClassOrObject(classOrObject: KtClassOrObject) {
        super.visitClassOrObject(classOrObject)
        if (classOrObject.annotationEntries.none { it.shortName?.asString() == "Module" }) return
        val body = classOrObject.body ?: return
        val branches = body.collectDescendantsOfType<KtExpression> {
            it is KtIfExpression || it is KtWhenExpression || it is KtTryExpression || it is KtLoopExpression
        }
        val coroutines = body.collectDescendantsOfType<KtCallExpression> { it.calleeExpression?.text in COROUTINES }
        for (found in branches + coroutines) {
            val what = (found as? KtCallExpression)?.calleeExpression?.text ?: found.firstChild.text
            report(CodeSmell(issue, Entity.from(found),
                "$what in the module ${classOrObject.name}: move it into a class or function a test can call."))
        }
    }

    private companion object {
        val COROUTINES = setOf("launch", "async", "runBlocking")
    }
}

/**
 * Dispatchers come injected (@Dispatcher, CoroutinesModule): a test swaps them for its own scheduler and sees
 * the work finish, and one place decides which pool a kind of work runs on. A hard-coded Dispatchers.IO
 * escapes the test's clock. detekt.yml excludes CoroutinesModule and the tests.
 */
public class InjectedDispatchers(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "Dispatchers are injected (@Dispatcher), not named.", Debt.FIVE_MINS)

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        if (expression.receiverExpression.text.substringAfterLast('.') != "Dispatchers") return
        report(CodeSmell(issue, Entity.from(expression),
            "${expression.text}: inject the dispatcher (@Dispatcher(BrickDispatchers.IO or .Default)) so a test can replace it."))
    }
}

/**
 * Time comes from one seam (Clock in core-model, Uptime in core-auth): a test fixes "now" and every class sees it.
 * A direct read of the system clock escapes that test. detekt.yml excludes the two seam files and the tests.
 */
public class SystemTime(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "Time comes from Clock or Uptime, not from the system directly.", Debt.FIVE_MINS)

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        val call = (expression.selectorExpression as? KtCallExpression)?.calleeExpression?.text ?: return
        check(expression, expression.receiverExpression.text, call)
    }

    override fun visitCallableReferenceExpression(expression: KtCallableReferenceExpression) {
        super.visitCallableReferenceExpression(expression)
        check(expression, expression.receiverExpression?.text ?: return, expression.callableReference.text)
    }

    private fun check(found: KtElement, receiver: String, member: String) {
        val owner = receiver.substringAfterLast('.')
        if (member !in FORBIDDEN[owner].orEmpty()) return
        report(CodeSmell(issue, Entity.from(found), "$owner.$member: take Clock (wall time) or Uptime (deadlines) instead."))
    }

    private companion object {
        val FORBIDDEN = mapOf(
            "System" to setOf("currentTimeMillis", "nanoTime"),
            "SystemClock" to setOf("elapsedRealtime", "uptimeMillis", "elapsedRealtimeNanos"),
        )
    }
}

/**
 * Every AlertDialog lies on windowSurface() (INVARIANTEN.md, „Abbrechen links, Hauptknopf rechts“): Material's
 * default container is a tone darker than the page in the light theme and the dialog's edge disappears.
 */
public class AlertDialogSurface(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Style,
        "An AlertDialog names its containerColor (windowSurface()).", Debt.FIVE_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text != "AlertDialog") return
        if (expression.valueArguments.any { it.getArgumentName()?.asName?.asString() == "containerColor" }) return
        report(CodeSmell(issue, Entity.from(expression), "AlertDialog without containerColor: pass windowSurface()."))
    }
}

/**
 * remember {} has no cleanup hook (INVARIANTEN.md, „Aufräumen“): an executor or ML Kit client made there leaks a
 * thread or native memory on every visit unless a DisposableEffect in the same function releases that very value.
 */
public class RememberedResource(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "What remember {} opens, a DisposableEffect closes.", Debt.TWENTY_MINS)

    override fun visitNamedFunction(function: KtNamedFunction) {
        super.visitNamedFunction(function)
        val effects = function.collectDescendantsOfType<KtCallExpression>()
            .filter { it.calleeExpression?.text == "DisposableEffect" }.map { it.text }
        for (property in function.collectDescendantsOfType<KtProperty>()) {
            val call = property.initializer as? KtCallExpression ?: continue
            if (call.calleeExpression?.text != "remember" || !OPENS.containsMatchIn(call.text)) continue
            val name = property.name ?: continue
            val used = Regex("\\b${Regex.escape(name)}\\b")
            if (effects.none { used.containsMatchIn(it) }) {
                report(CodeSmell(issue, Entity.from(property),
                    "$name = remember { … } is never released: close it in a DisposableEffect."))
            }
        }
    }

    private companion object {
        val OPENS = Regex("""Executors\.new\w*|\.getClient\(""")
    }
}

/**
 * collectAsState keeps collecting while the app is in the background: a flow of the store or the server keeps
 * working for a screen nobody sees. collectAsStateWithLifecycle stops at onStop and resumes with the last value.
 */
public class LifecycleCollect(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Performance,
        "Collect with collectAsStateWithLifecycle, not collectAsState.", Debt.FIVE_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text != "collectAsState") return
        report(CodeSmell(issue, Entity.from(expression), "collectAsState(): use collectAsStateWithLifecycle()."))
    }
}

/**
 * A screen's flow shared with SharingStarted.Eagerly keeps its upstream running for the ViewModel's whole life,
 * also while the screen is in the back stack or the app in the background. WhileSubscribed (WHILE_SHOWN) stops it
 * once nobody has looked for a moment and starts it again with the last value.
 */
public class EagerSharing(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Performance,
        "Share a screen's flow WhileSubscribed, not Eagerly.", Debt.FIVE_MINS)

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        if (expression.receiverExpression.text != "SharingStarted" || expression.selectorExpression?.text != "Eagerly") return
        report(CodeSmell(issue, Entity.from(expression), "SharingStarted.Eagerly: use WHILE_SHOWN (WhileSubscribed)."))
    }

    override fun visitImportDirective(importDirective: KtImportDirective) {
        super.visitImportDirective(importDirective)
        if (importDirective.importedFqName?.asString() != "kotlinx.coroutines.flow.SharingStarted.Companion.Eagerly") return
        report(CodeSmell(issue, Entity.from(importDirective), "Eagerly imported: use WHILE_SHOWN (WhileSubscribed)."))
    }
}

/**
 * A MutableStateFlow handed out lets any holder write the state its owner believes it alone decides. Owners keep
 * it private and hand out a StateFlow, or PageState to the collaborators of one page. [allowed] names the
 * exceptions as `Class.property`, each with its reason in detekt.yml.
 */
public class MutableStateExposed(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "A MutableStateFlow stays private to its owner.", Debt.TWENTY_MINS)

    private val allowed: List<String> by config(emptyList())

    override fun visitProperty(property: KtProperty) {
        super.visitProperty(property)
        if (property.isLocal) return
        val initializer = (property.initializer as? KtCallExpression)?.calleeExpression?.text
        check(property, property.typeReference?.text, initializer)
    }

    override fun visitParameter(parameter: KtParameter) {
        super.visitParameter(parameter)
        if (parameter.hasValOrVar()) check(parameter, parameter.typeReference?.text, null)
    }

    private fun check(declaration: org.jetbrains.kotlin.psi.KtNamedDeclaration, type: String?, initializer: String?) {
        if (declaration.hasModifier(KtTokens.PRIVATE_KEYWORD)) return
        val mutable = MUTABLE.any { type?.startsWith(it) == true || initializer == it }
        if (!mutable) return
        val owner = declaration.getStrictParentOfType<KtClassOrObject>()?.name
        val name = "$owner.${declaration.name}"
        if (name in allowed) return
        report(CodeSmell(issue, Entity.atName(declaration),
            "$name exposes a mutable flow: keep it private and hand out a StateFlow (or PageState), " +
                "or name it under MutableStateExposed.allowed with its reason."))
    }

    private companion object {
        val MUTABLE = listOf("MutableStateFlow", "MutableSharedFlow")
    }
}

/**
 * Only an area's *Graph.kt knows the NavController: a screen that navigates itself cannot be shown in a
 * test or a preview without a NavHost, and two screens would decide the same back stack.
 */
public class NavControllerInGraph(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "Only the area's *Graph.kt navigates; screens get callbacks.", Debt.TWENTY_MINS)

    override fun visitReferenceExpression(expression: org.jetbrains.kotlin.psi.KtReferenceExpression) {
        super.visitReferenceExpression(expression)
        val name = (expression as? KtNameReferenceExpression)?.getReferencedName() ?: return
        if (name !in NAMES) return
        if (expression.containingKtFile.name.endsWith("Graph.kt")) return
        report(CodeSmell(issue, Entity.from(expression),
            "$name outside a *Graph.kt: pass the screen a callback, the graph navigates."))
    }

    private companion object {
        val NAMES = setOf("navController", "NavController", "NavHostController", "rememberNavController")
    }
}

/**
 * The app has one message host (AppNavigation, rememberMessages in core-ui). A screen that builds its own shows
 * only what it posts itself: what its ViewModel reports waits on the app's host until the next tab.
 */
public class OwnMessageHost(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "Show messages on the app's host (rememberMessages), not on one of the screen's own.", Debt.FIVE_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.text ?: return
        if (name == "SnackbarHostState") {
            report(CodeSmell(issue, Entity.from(expression), "SnackbarHostState(): use rememberMessages() and MessageHost."))
        }
    }
}

/**
 * Logcat is readable by adb, bug reports and OEM log collectors, and R8 strips only android.util.Log in the
 * release: a stack trace or println would carry URLs and server answers out. Everything goes through AppLog,
 * which drops the details; this rule finds the raw ways syntactically, since detekt runs without types here.
 */
public class RawLog(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Security,
        "Write to Logcat only through AppLog.", Debt.FIVE_MINS)

    override fun visitImportDirective(importDirective: KtImportDirective) {
        super.visitImportDirective(importDirective)
        val path = importDirective.importPath?.pathStr ?: return
        if (path == LOG || path.startsWith("$LOG.")) report(importDirective, "import $path")
    }

    override fun visitDotQualifiedExpression(expression: KtDotQualifiedExpression) {
        super.visitDotQualifiedExpression(expression)
        val text = expression.receiverExpression.text
        if (text == LOG || text in STREAMS) report(expression, expression.text.substringBefore('('))
    }

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.text ?: return
        val receiver = (expression.parent as? KtDotQualifiedExpression)?.takeIf { it.selectorExpression == expression }
        when {
            name == "printStackTrace" && expression.valueArguments.isEmpty() -> report(expression, "printStackTrace()")
            name in PRINTS && (receiver == null || receiver.receiverExpression.text == "kotlin.io") -> report(expression, "$name()")
        }
    }

    private fun report(at: KtElement, what: String) =
        report(CodeSmell(issue, Entity.from(at), "$what writes to Logcat; use AppLog, which keeps details out."))

    private companion object {
        const val LOG = "android.util.Log"
        val STREAMS = setOf("System.out", "System.err", "java.lang.System.out", "java.lang.System.err")
        val PRINTS = setOf("println", "print")
    }
}

/**
 * A tappable area without role and label reads as "double tap to activate": TalkBack names neither what it is nor
 * what happens. Compose's clickable and combinedClickable therefore name both, and a long press its own label.
 * Glance's clickable (widgets) takes an action, not these parameters, so only Compose's import counts.
 */
public class ClickSemantics(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "clickable and combinedClickable name role and onClickLabel.", Debt.FIVE_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.text ?: return
        if (name !in NAMES || !importsCompose(expression, name)) return
        val named = expression.valueArguments.mapNotNull { it.getArgumentName()?.asName?.asString() }.toSet()
        val missing = REQUIRED.filter { it !in named } +
            listOf("onLongClickLabel").filter { "onLongClick" in named && it !in named }
        if (missing.isNotEmpty()) {
            report(CodeSmell(issue, Entity.from(expression),
                "$name() without ${missing.joinToString()}: TalkBack reads only \"double tap to activate\"."))
        }
    }

    private fun importsCompose(expression: KtCallExpression, name: String): Boolean =
        expression.containingKtFile.importDirectives.any {
            val path = it.importPath?.pathStr
            path == "$PACKAGE.$name" || path == "$PACKAGE.*"
        }

    private companion object {
        const val PACKAGE = "androidx.compose.foundation"
        val NAMES = setOf("clickable", "combinedClickable")
        val REQUIRED = listOf("role", "onClickLabel")
    }
}

/**
 * Screen tests take their compose rule from core-ui's test fixtures, which switch the Accessibility Test Framework
 * on: a test built on the plain rule would tap through a screen without anyone checking names, targets or contrast.
 * Switching the checks off or muting a finding is reported as well; a finding is fixed in the screen.
 */
public class ComposeRuleWithChecks(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "Screen tests use the compose rules with accessibility checks.", Debt.FIVE_MINS)

    override fun visitImportDirective(importDirective: KtImportDirective) {
        super.visitImportDirective(importDirective)
        val path = importDirective.importPath?.pathStr ?: return
        if (path in PLAIN_RULES) {
            report(CodeSmell(issue, Entity.from(importDirective),
                "import $path: use ch.brickinventoryapp.ui.testing.${path.substringAfterLast('.')}, which checks accessibility."))
        }
    }

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.text ?: return
        if (name in MUTING) report(CodeSmell(issue, Entity.from(expression), "$name(): fix the finding instead of muting it."))
    }

    private companion object {
        val PLAIN_RULES = listOf("androidx.compose.ui.test.junit4", "androidx.compose.ui.test.junit4.v2")
            .flatMap { pkg -> listOf("createComposeRule", "createAndroidComposeRule").map { "$pkg.$it" } }.toSet()
        val MUTING = setOf("disableAccessibilityChecks", "setSuppressingResultMatcher")
    }
}
