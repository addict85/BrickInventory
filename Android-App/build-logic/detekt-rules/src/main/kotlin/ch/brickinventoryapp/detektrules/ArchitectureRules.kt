package ch.brickinventoryapp.detektrules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import io.gitlab.arturbosch.detekt.api.config
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtClass
import org.jetbrains.kotlin.psi.KtConstructor
import org.jetbrains.kotlin.psi.KtImportDirective
import org.jetbrains.kotlin.psi.KtNameReferenceExpression
import org.jetbrains.kotlin.psi.KtNamedFunction
import org.jetbrains.kotlin.psi.KtReferenceExpression
import org.jetbrains.kotlin.psi.KtWhenConditionIsPattern
import org.jetbrains.kotlin.psi.KtWhenExpression
import org.jetbrains.kotlin.psi.psiUtil.getStrictParentOfType

/** The rules that hold INVARIANTEN.md's architecture; BrickInventoryRules adds them to its set. */
internal fun architectureRules(config: Config): List<Rule> = listOf(OneJson(config), InjectDefaults(config),
    OutcomeWhenElse(config), ViewModelParameter(config), BackHandlerWithoutDeviceTest(config))

/**
 * One Json configuration (INVARIANTEN.md, „Eine Json-Konfiguration“): a second `Json { }` reads what the first
 * wrote with other rules (unknown keys, defaults). Only BrickJson.kt builds it; everyone else takes the injected
 * `Json`, and only the DI module names `BrickJson` (detekt.yml excludes both files).
 */
public class OneJson(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "One Json configuration, injected as Json.", Debt.FIVE_MINS)

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text !in setOf("Json", "kotlinx.serialization.json.Json")) return
        report(CodeSmell(issue, Entity.from(expression), "a second Json configuration: inject Json (BrickJson) instead."))
    }

    override fun visitReferenceExpression(expression: KtReferenceExpression) {
        super.visitReferenceExpression(expression)
        if ((expression as? KtNameReferenceExpression)?.getReferencedName() != "BrickJson") return
        if (expression.getStrictParentOfType<KtImportDirective>() != null) return
        report(CodeSmell(issue, Entity.from(expression), "BrickJson named directly: take the injected Json."))
    }
}

/**
 * Hilt never uses a default value of an @Inject constructor; it only serves tests and suggests a silent
 * "unlocked" or "no-op" in production code. A test that forgets the value then checks other behaviour than the
 * app. Test builders belong in testFixtures (data.testing).
 */
public class InjectDefaults(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "No default values in an @Inject constructor; test builders live in testFixtures.", Debt.FIVE_MINS)

    override fun visitClass(klass: KtClass) {
        super.visitClass(klass)
        val constructors: List<KtConstructor<*>> = listOfNotNull(klass.primaryConstructor) + klass.secondaryConstructors
        for (constructor in constructors.filter { c -> c.annotationEntries.any { it.shortName?.asString() == "Inject" } }) {
            for (parameter in constructor.valueParameters.filter { it.hasDefaultValue() }) {
                report(CodeSmell(issue, Entity.atName(parameter),
                    "${klass.name}(${parameter.name} = ${parameter.defaultValue?.text}): Hilt ignores it; " +
                        "pass it in the test builder (testFixtures) instead."))
            }
        }
    }
}

/**
 * Outcome has two variants on purpose (INVARIANTEN.md, „Outcome hat zwei Varianten“): a new one shall break
 * the build where it must be handled, which an `else` branch prevents. Without type resolution the rule takes a
 * branch `is Outcome.Success` or `is Outcome.Failure` as the sign that the subject is an Outcome.
 */
public class OutcomeWhenElse(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "No else in a when over Outcome.", Debt.FIVE_MINS)

    override fun visitWhenExpression(expression: KtWhenExpression) {
        super.visitWhenExpression(expression)
        val overOutcome = expression.entries.flatMap { it.conditions.toList() }.any { condition ->
            (condition as? KtWhenConditionIsPattern)?.typeReference?.text?.removeSuffix("<*>")?.trim() in VARIANTS
        }
        val otherwise = expression.elseExpression ?: return
        if (overOutcome) {
            report(CodeSmell(issue, Entity.from(otherwise),
                "else in a when over Outcome: name both variants, so a new one breaks the build here."))
        }
    }

    private companion object {
        val VARIANTS = setOf("Outcome.Success", "Outcome.Failure")
    }
}

/**
 * Screens are stateless (INVARIANTEN.md, „Bildschirme sind zustandslos“): only a composable `…Route` takes a
 * ViewModel and hands values and callbacks on, so everything below it can be shown in a test or preview.
 * [allowed] names the exceptions, each with its reason in detekt.yml.
 */
public class ViewModelParameter(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "Only a composable *Route takes a ViewModel.", Debt.TWENTY_MINS)

    private val allowed: List<String> by config(emptyList())

    override fun visitNamedFunction(function: KtNamedFunction) {
        super.visitNamedFunction(function)
        val name = function.name ?: return
        if (name.endsWith("Route") || name in allowed) return
        if (function.annotationEntries.none { it.shortName?.asString() == "Composable" }) return
        for (parameter in function.valueParameters) {
            val type = parameter.typeReference?.text?.removeSuffix("?")?.trim() ?: continue
            if (!type.endsWith("ViewModel")) continue
            report(CodeSmell(issue, Entity.atName(parameter),
                "$name takes ${parameter.name}: $type; only a *Route takes a ViewModel and hands values and callbacks on."))
        }
    }
}

/**
 * An own BackHandler changes the back gesture, which only a device shows (INVARIANTEN.md, „SDK“): each one is
 * named under [allowed] by its file, together with the device test that swipes it.
 */
public class BackHandlerWithoutDeviceTest(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Defect,
        "No own BackHandler without a device test of the back gesture.", Debt.TWENTY_MINS)

    /** `File.kt:DeviceTest` per allowed back handler. */
    private val allowed: List<String> by config(emptyList())

    override fun visitCallExpression(expression: KtCallExpression) {
        super.visitCallExpression(expression)
        if (expression.calleeExpression?.text !in setOf("BackHandler", "PredictiveBackHandler")) return
        // detekt names the file by its path; the list names it by its name.
        val file = expression.containingKtFile.name.substringAfterLast('/').substringAfterLast('\\')
        if (allowed.any { it.substringBefore(':').trim() == file }) return
        report(CodeSmell(issue, Entity.from(expression),
            "${expression.calleeExpression?.text} in $file: add a device test of the back gesture and name both " +
                "under BackHandlerWithoutDeviceTest.allowed."))
    }
}
