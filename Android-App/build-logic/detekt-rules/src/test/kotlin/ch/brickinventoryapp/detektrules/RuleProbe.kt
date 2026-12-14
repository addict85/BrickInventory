package ch.brickinventoryapp.detektrules

import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Rule
import org.jetbrains.kotlin.cli.common.messages.MessageCollector
import org.jetbrains.kotlin.cli.jvm.compiler.EnvironmentConfigFiles
import org.jetbrains.kotlin.cli.jvm.compiler.KotlinCoreEnvironment
import org.jetbrains.kotlin.com.intellij.openapi.util.Disposer
import org.jetbrains.kotlin.config.CommonConfigurationKeys
import org.jetbrains.kotlin.config.CompilerConfiguration
import org.jetbrains.kotlin.psi.KtPsiFactory
import org.junit.Assert.assertEquals

/** Each row: name → (code, number of findings). */
internal fun table(rule: Rule, vararg rows: Pair<String, Pair<String, Int>>) = tableIn("Probe.kt", rule, *rows)

/** As [table], with the probe in a file named [file]. */
internal fun tableIn(file: String, rule: Rule, vararg rows: Pair<String, Pair<String, Int>>) {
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
internal fun config(vararg rules: Pair<String, Map<String, Any>>): Config =
    MapConfig(rules.associate { (id, values) -> id to (values + ("active" to true)) })

private class MapConfig(private val values: Map<String, Any>) : Config {
    @Suppress("UNCHECKED_CAST")
    override fun subConfig(key: String): Config = MapConfig(values[key] as? Map<String, Any> ?: emptyMap())

    @Suppress("UNCHECKED_CAST")
    override fun <T : Any> valueOrDefault(key: String, default: T): T = values[key] as? T ?: default

    @Suppress("UNCHECKED_CAST")
    override fun <T : Any> valueOrNull(key: String): T? = values[key] as? T
}

private val psi: KtPsiFactory by lazy {
    val configuration = CompilerConfiguration().apply { put(CommonConfigurationKeys.MESSAGE_COLLECTOR_KEY, MessageCollector.NONE) }
    val environment = KotlinCoreEnvironment.createForProduction(
        Disposer.newDisposable(), configuration, EnvironmentConfigFiles.JVM_CONFIG_FILES)
    KtPsiFactory(environment.project, markGenerated = false)
}
