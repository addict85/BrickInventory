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
import org.jetbrains.kotlin.psi.KtClass
import org.jetbrains.kotlin.psi.KtParameter
import org.jetbrains.kotlin.psi.KtTypeAlias

/** The project's structure rules; config/detekt/detekt.yml and the module files switch them on. */
public class BrickInventoryRules : RuleSetProvider {
    override val ruleSetId: String = "brickinventory"

    override fun instance(config: Config): RuleSet =
        RuleSet(ruleSetId, listOf(StateWidth(config), MoneyAsDouble(config), RepositoryArea(config)))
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
