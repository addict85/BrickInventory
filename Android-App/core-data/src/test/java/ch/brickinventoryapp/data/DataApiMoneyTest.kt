package ch.brickinventoryapp.data

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.lang.reflect.Executable
import java.lang.reflect.Modifier
import java.util.jar.JarFile

/**
 * What the areas pass to the data layer as a price or amount is [ch.brickinventoryapp.model.domain.Money]:
 * a Double rounds on the way (0.1 + 0.2) and lets a screen hand over a chart value as a price.
 * Read from the compiled core-data-api (its parameter names are kept, see its build file), not
 * from the source text, so a Double behind a typealias or a default counts too.
 *
 * Counter-checks (run here):
 *   `fun probe(unitPrice: Double?) = Unit` in MinifigsRepository → red “DefaultImpls.probe(unitPrice: Double)”
 *   javaParameters off in core-data-api → red “parameter names are missing …”
 */
class DataApiMoneyTest {

    private val moneyName = Regex("price|amount|value|money", RegexOption.IGNORE_CASE)
    private val doubles = setOf(Double::class.javaPrimitiveType, Double::class.javaObjectType)

    private fun apiClasses(): List<Class<*>> {
        val loader = javaClass.classLoader
        val names = loader.getResources(PACKAGE).toList().flatMap { url ->
            when (url.protocol) {
                "file" -> File(url.toURI()).walkTopDown().filter { it.extension == "class" }
                    .map { "$PACKAGE/" + it.relativeTo(File(url.toURI())).invariantSeparatorsPath }.toList()
                "jar" -> JarFile(url.path.substringAfter("file:").substringBefore("!")).use { jar ->
                    jar.entries().toList().map { it.name }.filter { it.startsWith("$PACKAGE/") && it.endsWith(".class") }
                }
                else -> emptyList()
            }
        }
        return names.distinct().map { Class.forName(it.removeSuffix(".class").replace('/', '.'), false, loader) }
    }

    @Test
    fun `core-data-api takes prices and amounts as Money, never as Double`() {
        val executables = apiClasses().filter { Modifier.isPublic(it.modifiers) }.flatMap { c ->
            (c.declaredMethods.toList() + c.declaredConstructors.toList())
                .filter { Modifier.isPublic(it.modifiers) && !it.isSynthetic }
                .map { c to it }
        }
        val parameters = executables.flatMap { (c, e: Executable) -> e.parameters.map { Triple(c, e, it) } }
        val unnamed = parameters.filterNot { it.third.isNamePresent }.map { "${it.first.simpleName}.${it.second.name}" }.distinct()
        assertTrue("parameter names are missing in the bytecode (javaParameters): ${unnamed.take(5)}", unnamed.isEmpty())

        val named = parameters.filter { moneyName.containsMatchIn(it.third.name) }
        val wrong = named.filter { it.third.type in doubles }
            .map { (c, e, p) -> "${c.simpleName}.${e.name}(${p.name}: Double)" }
        assertTrue("core-data-api passes money as Double:\n  " + wrong.joinToString("\n  "), wrong.isEmpty())
        val money = named.count { it.third.type.simpleName == "Money" || it.third.type == Long::class.javaPrimitiveType }
        assertTrue("only $money money parameters found — does the search still reach the interfaces?", money >= 5)
    }

    private companion object {
        const val PACKAGE = "ch/brickinventoryapp/dataapi"
    }
}
