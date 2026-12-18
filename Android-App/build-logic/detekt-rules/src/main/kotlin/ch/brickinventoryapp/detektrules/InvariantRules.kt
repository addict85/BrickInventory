package ch.brickinventoryapp.detektrules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import io.gitlab.arturbosch.detekt.api.config
import org.jetbrains.kotlin.com.intellij.psi.PsiElement
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtClassOrObject
import org.jetbrains.kotlin.psi.KtDotQualifiedExpression
import org.jetbrains.kotlin.psi.KtFile
import org.jetbrains.kotlin.psi.KtLambdaExpression
import org.jetbrains.kotlin.psi.KtNamedDeclaration
import org.jetbrains.kotlin.psi.KtNamedFunction
import org.jetbrains.kotlin.psi.KtObjectDeclaration
import org.jetbrains.kotlin.psi.KtParameter
import org.jetbrains.kotlin.psi.KtProperty
import org.jetbrains.kotlin.psi.KtTryExpression
import org.jetbrains.kotlin.psi.KtValueArgument
import org.jetbrains.kotlin.psi.psiUtil.collectDescendantsOfType
import org.jetbrains.kotlin.psi.psiUtil.getStrictParentOfType

/** The rules that turn INVARIANTEN.md's review checks into findings; BrickInventoryRules adds them to its set. */
internal fun invariantRules(config: Config): List<Rule> = listOf(StableModelValues(config), CameraFocus(config),
    CameraBinding(config), KeyedLazyItems(config), ViewModelInRoute(config))

/**
 * compose-stability.conf declares these types stable, so Compose skips a composable whose argument equals the last
 * one. That holds only while every property is a val of an immutable type: a var or a mutable collection changes
 * unseen and the screen keeps the old value. [entries] are the conf's lines (Detekt.kt hands them over); an entry
 * ending in `.**` covers a package, any other one class and its nested classes.
 */
public class StableModelValues(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "A type compose-stability.conf declares stable holds only vals of immutable types.", Debt.TWENTY_MINS)

    private val entries: List<String> by config(emptyList())
    private val mutableTypes: String by config(MUTABLE_TYPES)

    override fun visitClassOrObject(classOrObject: KtClassOrObject) {
        super.visitClassOrObject(classOrObject)
        // A companion's values belong to no instance Compose compares.
        if (classOrObject is KtObjectDeclaration && classOrObject.isCompanion()) return
        val name = classOrObject.fqName?.asString() ?: return
        if (entries.none { covers(it.trim(), name) }) return
        val mutable = Regex(mutableTypes)
        val stored: List<KtNamedDeclaration> = classOrObject.primaryConstructorParameters.filter { it.hasValOrVar() } +
            classOrObject.body?.properties.orEmpty()
        for (declaration in stored) {
            val (isVar, type) = when (declaration) {
                is KtParameter -> declaration.isMutable to declaration.typeReference?.text
                is KtProperty -> declaration.isVar to declaration.typeReference?.text
                else -> continue
            }
            val made = ((declaration as? KtProperty)?.initializer as? KtCallExpression)?.calleeExpression?.text
            val what = when {
                isVar -> "is a var"
                type != null && mutable.containsMatchIn(type) -> "has the mutable type $type"
                type == null && made != null && (mutable.containsMatchIn(made) || MUTABLE_FACTORIES.matches(made)) ->
                    "is made by $made()"
                else -> continue
            }
            report(CodeSmell(issue, Entity.atName(declaration),
                "$name.${declaration.name} $what, but compose-stability.conf declares $name stable: make it a val of " +
                    "an immutable type (List, Map, Set), or take the type out of the conf."))
        }
    }

    private fun covers(entry: String, name: String): Boolean {
        if (entry.endsWith(".**")) return name.startsWith(entry.removeSuffix("**"))
        val type = entry.substringBefore('<')
        return name == type || name.startsWith("$type.")
    }

    private companion object {
        const val MUTABLE_TYPES = """\b(Mutable\w*|Array|(Byte|Short|Int|Long|Float|Double|Char|Boolean)Array|ArrayList|""" +
            """HashMap|HashSet|LinkedHashMap|LinkedHashSet|ArrayDeque|StringBuilder|Atomic\w*|Date|Calendar)\b"""
        val MUTABLE_FACTORIES = Regex("""mutable\w*Of|arrayListOf|hashMapOf|hashSetOf|linkedMapOf|linkedSetOf|\w*[aA]rrayOf""")
    }
}

/**
 * Autofocus (INVARIANTEN.md, „Kamera“): the tap focuses only from the one touch listener, set in the AndroidView's
 * factory, and the action keeps its point (disableAutoCancel). A second listener replaces the first; a timed
 * startFocusAndMetering fights continuous autofocus. [setter] is the shared helper that sets the listener.
 */
public class CameraFocus(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "Tap-to-focus only from the one touch listener, set in the factory, with disableAutoCancel().", Debt.TWENTY_MINS)

    private val setter: String by config("tapToFocus")

    override fun visitKtFile(file: KtFile) {
        super.visitKtFile(file)
        val calls = file.collectDescendantsOfType<KtCallExpression>()
        for (name in listOf("setOnTouchListener", setter)) {
            calls.filter { it.calleeExpression?.text == name }.drop(1).forEach {
                report(CodeSmell(issue, Entity.from(it), "A second $name in this file replaces the first listener; keep exactly one."))
            }
        }
        for (call in calls) {
            when (call.calleeExpression?.text) {
                "startFocusAndMetering" -> if (lambdaOf(call, "setOnTouchListener") == null) {
                    report(CodeSmell(issue, Entity.from(call), "startFocusAndMetering outside the touch listener: focus only on a tap."))
                }
                setter -> if (!inFactory(call)) {
                    report(CodeSmell(issue, Entity.from(call), "$setter outside an AndroidView factory: the listener belongs to the view's creation."))
                }
                "Builder" -> {
                    val receiver = (call.parent as? KtDotQualifiedExpression)?.receiverExpression?.text
                    if (receiver?.substringAfterLast('.') != "FocusMeteringAction") continue
                    if (!chainOf(call).text.contains(".disableAutoCancel()")) {
                        report(CodeSmell(issue, Entity.from(call),
                            "FocusMeteringAction without disableAutoCancel(): the camera drops the tapped point after a few seconds."))
                    }
                }
            }
        }
    }

    private fun inFactory(call: KtCallExpression): Boolean = generateSequence<PsiElement>(call) { it.parent }
        .filterIsInstance<KtValueArgument>().any { it.getArgumentName()?.asName?.asString() == "factory" }
}

/**
 * CameraX 1.6 (INVARIANTEN.md, „Kamera“): the provider's `get()` and the whole binding stand in a `try`, since
 * CameraX throws when the camera is busy; the analysis stays YUV (RGBA loads an unaligned native library), and
 * preview and analysis bind as one session that carries the continuous autofocus.
 */
public class CameraBinding(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "Bind the camera inside a try, as one session with continuous autofocus, analysing YUV.", Debt.TWENTY_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        when (expression.calleeExpression?.text) {
            "bindToLifecycle", "unbindAll" -> {
                if (!inTry(expression)) report(expression, "${expression.calleeExpression?.text}() outside a try: CameraX throws when the camera is busy.")
                if (expression.calleeExpression?.text == "bindToLifecycle" && expression.valueArguments.size > SESSION_ARGUMENTS) {
                    report(expression, "bindToLifecycle with single use cases: bind one SessionConfig that sets CONTROL_AF_MODE.")
                }
            }
            "addListener" -> {
                val future = (expression.parent as? KtDotQualifiedExpression)?.receiverExpression?.text ?: return
                val body = expression.valueArguments.mapNotNull { it.getArgumentExpression() as? KtLambdaExpression }
                for (get in body.flatMap { it.collectDescendantsOfType<KtCallExpression>() }) {
                    val receiver = (get.parent as? KtDotQualifiedExpression)?.receiverExpression?.text
                    if (get.calleeExpression?.text == "get" && receiver == future && !inTry(get)) {
                        report(get, "$future.get() outside a try: it throws since CameraX 1.4 when the camera is busy.")
                    }
                }
            }
            "setOutputImageFormat" -> if (expression.valueArguments.none { "YUV_420_888" in it.text }) {
                report(expression, "The analysis reads YUV_420_888; RGBA loads an unaligned native library.")
            }
            "Builder" -> {
                val receiver = (expression.parent as? KtDotQualifiedExpression)?.receiverExpression?.text
                if (receiver?.substringAfterLast('.') == "SessionConfig" && "CONTROL_AF_MODE_CONTINUOUS_PICTURE" !in chainOf(expression).text) {
                    report(expression, "A camera session without CONTROL_AF_MODE_CONTINUOUS_PICTURE: the device would choose the focus.")
                }
            }
        }
    }

    /** Inside the try block (not a catch) before the enclosing lambda or function ends. */
    private fun inTry(call: KtCallExpression): Boolean {
        var child: PsiElement = call
        var parent = call.parent
        while (parent != null && parent !is KtLambdaExpression && parent !is KtNamedFunction) {
            if (parent is KtTryExpression && parent.tryBlock == child) return true
            child = parent
            parent = parent.parent
        }
        return false
    }

    private fun report(at: KtCallExpression, message: String) = report(CodeSmell(issue, Entity.from(at), message))

    private companion object {
        /** Lifecycle owner, selector and one SessionConfig. */
        const val SESSION_ARGUMENTS = 3
    }
}

/**
 * Keys (INVARIANTEN.md, „Listen“): where `items(…, key = …)` and an `item { }` stand in one lazy list, the item
 * needs a key too. Without one it takes its index as key and shifts with every keyed row above it, so the list
 * loses its scroll position and animations jump.
 */
public class KeyedLazyItems(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "In a lazy list with keyed items, every item { } has a key.", Debt.FIVE_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text !in LISTS) return
        check(expression.lambdaArguments.mapNotNull { it.getLambdaExpression() }, expression)
    }

    override fun visitNamedFunction(function: KtNamedFunction) {
        super.visitNamedFunction(function)
        if (function.receiverTypeReference?.text?.substringAfterLast('.') !in SCOPES) return
        check(listOfNotNull(function.bodyExpression), function)
    }

    private fun check(bodies: List<PsiElement>, owner: PsiElement) {
        // Calls of a nested list belong to that list.
        val calls = bodies.flatMap { it.collectDescendantsOfType<KtCallExpression>() }.filter { owningList(it) == owner }
        val keyed = calls.any { it.calleeExpression?.text in ROWS && it.valueArguments.any { a -> a.getArgumentName()?.asName?.asString() == "key" } }
        if (!keyed) return
        for (single in calls.filter { it.calleeExpression?.text in SINGLES }) {
            val hasKey = single.valueArguments.any { a ->
                a.getArgumentName()?.asName?.asString() == "key" || (a.getArgumentName() == null && a.getArgumentExpression() !is KtLambdaExpression)
            }
            if (!hasKey) {
                report(CodeSmell(issue, Entity.from(single),
                    "${single.calleeExpression?.text} without a key beside keyed items: give it a fixed key, e.g. key = \"header\"."))
            }
        }
    }

    private fun owningList(call: KtCallExpression): PsiElement? {
        var parent = call.parent
        while (parent != null) {
            if (parent is KtCallExpression && parent.calleeExpression?.text in LISTS) return parent
            if (parent is KtNamedFunction && parent.receiverTypeReference?.text?.substringAfterLast('.') in SCOPES) return parent
            parent = parent.parent
        }
        return null
    }

    private companion object {
        val LISTS = setOf("LazyColumn", "LazyRow", "LazyVerticalGrid", "LazyHorizontalGrid", "LazyVerticalStaggeredGrid",
            "LazyHorizontalStaggeredGrid")
        val SCOPES = setOf("LazyListScope", "LazyGridScope", "LazyStaggeredGridScope")
        val ROWS = setOf("items", "itemsIndexed")
        val SINGLES = setOf("item", "stickyHeader")
    }
}

/**
 * Screens are stateless (INVARIANTEN.md, „Bildschirme sind zustandslos“): only a …Route or a navigation
 * destination (an extension of NavGraphBuilder, or a function handed its NavBackStackEntry) fetches a ViewModel. A screen that fetches its own cannot be shown
 * in a test or preview without Hilt. [allowed] names exceptions by function, each with its reason in detekt.yml.
 */
public class ViewModelInRoute(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "Only a *Route or a navigation destination fetches a ViewModel.", Debt.TWENTY_MINS)

    private val allowed: List<String> by config(emptyList())

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        val name = expression.calleeExpression?.text ?: return
        if (name !in FETCHES) return
        val function = expression.getStrictParentOfType<KtNamedFunction>()
        val owner = function?.name
        if (owner != null && (owner.endsWith("Route") || owner in allowed)) return
        if (function?.receiverTypeReference?.text?.substringAfterLast('.') == "NavGraphBuilder") return
        // Handed the destination's back stack entry, the function is part of that destination.
        if (function?.valueParameters?.any { it.typeReference?.text?.substringAfterLast('.') == "NavBackStackEntry" } == true) return
        if (expression.containingKtFile.name.endsWith("Graph.kt")) return
        report(CodeSmell(issue, Entity.from(expression),
            "$name() in ${owner ?: "a top-level expression"}: fetch it in a …Route and hand the screen state and callbacks."))
    }

    private companion object {
        val FETCHES = setOf("hiltViewModel", "viewModel")
    }
}

/** The lambda passed to the nearest enclosing call named [name], or null if the element lies in none. */
internal fun lambdaOf(element: PsiElement, name: String): KtLambdaExpression? {
    var parent = element.parent
    while (parent != null) {
        if (parent is KtLambdaExpression && parent.getStrictParentOfType<KtCallExpression>()?.calleeExpression?.text == name) return parent
        parent = parent.parent
    }
    return null
}

/** The whole call chain [call] begins, e.g. `Builder(…).add(…).build()`. */
internal fun chainOf(call: KtCallExpression): PsiElement {
    var top: PsiElement = call
    while (true) {
        val up = top.parent as? KtDotQualifiedExpression ?: return top
        top = up
    }
}
