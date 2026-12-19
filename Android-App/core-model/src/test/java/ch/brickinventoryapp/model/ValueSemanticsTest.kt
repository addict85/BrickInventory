package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.domain.Money
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.lang.reflect.Constructor
import java.lang.reflect.Modifier
import java.lang.reflect.Proxy
import java.math.BigDecimal
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.util.jar.JarFile

/**
 * Every data class of the module compares by value: StateFlow drops a state equal to the last one, and Compose
 * skips a composable whose argument equals the previous one (compose-stability.conf declares the model packages
 * stable). Each class is built twice from the same arguments and once from others; the two twins must be equal
 * with the same hash and text, the third must differ. StableModelValues (detekt) keeps out var and mutable types;
 * this test sees what that rule cannot: a class that is no data class any more, or a field compared by identity.
 *
 * Counter-checks (by hand, not run in this change):
 *   A  `data class SumsView` → `class SumsView` → red „…ValuationView: twins differ“ (the nested value compares
 *      by identity);
 *   B  a ByteArray property added to a data class → red „…: twins differ“ (arrays compare by identity);
 *   C  MetricsView with `override fun equals(other: Any?) = other is MetricsView` (and a matching hashCode) →
 *      red „…MetricsView: other arguments, same value“;
 *   D  the class scan rooted at the test classes instead of Money's → red „only 0 data classes found“.
 */
class ValueSemanticsTest {

    private val classes: List<Class<*>> by lazy { moduleClasses() }

    @Test
    fun `every data class of the model compares by value`() {
        val data = classes.filter(::isDataClass)
        // Fewer would mean the scan lost the class folder, not that the model shrank.
        assertTrue("only ${data.size} data classes found", data.size >= MIN_DATA_CLASSES)
        val wrong = data.mapNotNull { type ->
            val result = runCatching {
                val twin = build(type, 1)
                val other = build(type, 2)
                when {
                    twin.first != build(type, 1).first -> "twins differ"
                    twin.first.hashCode() != build(type, 1).first.hashCode() -> "twins hash differently"
                    twin.first.toString() != build(type, 1).first.toString() -> "twins read differently"
                    twin.second != other.second && twin.first == other.first -> "other arguments, same value"
                    else -> null
                }
            }
            (result.exceptionOrNull()?.let { "not buildable: $it" } ?: result.getOrNull())?.let { "${type.name}: $it" }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** An instance of [type] from arguments derived from [seed], with those arguments. */
    private fun build(type: Class<*>, seed: Int, depth: Int = 0): Pair<Any, List<Any?>> {
        check(depth < MAX_DEPTH) { "nested too deep at ${type.name}" }
        val constructor = constructorOf(type)
        val arguments = constructor.genericParameterTypes.indices.map { i ->
            value(constructor.parameterTypes[i], seed + i, depth)
        }
        return constructor.newInstance(*arguments.toTypedArray()) to arguments
    }

    /** The primary constructor: the widest one the compiler did not generate (defaults, value-class markers). */
    private fun constructorOf(type: Class<*>): Constructor<*> =
        type.declaredConstructors.filter { !it.isSynthetic }.maxBy { it.parameterCount }.also { it.isAccessible = true }

    @Suppress("CyclomaticComplexMethod")
    private fun value(type: Class<*>, seed: Int, depth: Int): Any? = when {
        type == String::class.java || type == Any::class.java -> "v$seed"
        type == Int::class.javaPrimitiveType || type == Int::class.javaObjectType -> seed
        type == Long::class.javaPrimitiveType || type == Long::class.javaObjectType -> seed.toLong()
        type == Double::class.javaPrimitiveType || type == Double::class.javaObjectType -> seed + HALF
        type == Float::class.javaPrimitiveType || type == Float::class.javaObjectType -> seed + HALF.toFloat()
        type == Boolean::class.javaPrimitiveType || type == Boolean::class.javaObjectType -> seed % 2 == 1
        type == Short::class.javaPrimitiveType || type == Short::class.javaObjectType -> seed.toShort()
        type == Byte::class.javaPrimitiveType || type == Byte::class.javaObjectType -> seed.toByte()
        type == Char::class.javaPrimitiveType || type == Char::class.javaObjectType -> 'a' + seed
        type == Instant::class.java -> Instant.ofEpochSecond(seed * DAY)
        type == LocalDate::class.java -> LocalDate.ofEpochDay(seed.toLong())
        type == Duration::class.java -> Duration.ofSeconds(seed.toLong())
        type == BigDecimal::class.java -> BigDecimal.valueOf(seed.toLong())
        Set::class.java.isAssignableFrom(type) -> setOf("v$seed")
        List::class.java.isAssignableFrom(type) || type == Collection::class.java || type == Iterable::class.java -> listOf("v$seed")
        Map::class.java.isAssignableFrom(type) -> mapOf("k" to "v$seed")
        type.isEnum -> type.enumConstants.let { it[seed % it.size] }
        else -> instanceOf(type, seed, depth)
    }

    /** A model type, an object, a boxed value class, or for an interface from outside one shared stand-in. */
    private fun instanceOf(type: Class<*>, seed: Int, depth: Int): Any {
        if (isObject(type)) return type.getDeclaredField("INSTANCE").get(null)
        type.declaredMethods.firstOrNull { it.name == "box-impl" }?.let { return it.invoke(null, value(it.parameterTypes[0], seed, depth)) }
        val abstract = type.isInterface || Modifier.isAbstract(type.modifiers)
        if (!abstract) return build(type, seed, depth + 1).first
        // An object or a data class of the sealed family; an anonymous implementation would compare by identity.
        classes.filter { type.isAssignableFrom(it) && it != type && !it.isAnonymousClass }
            .firstOrNull { isObject(it) || isDataClass(it) }?.let { return instanceOf(it, seed, depth + 1) }
        // A shared instance from the type itself (Json.Default, StepBinding.WITHOUT).
        type.fields.firstOrNull { Modifier.isStatic(it.modifiers) && type.isAssignableFrom(it.type) }?.let { return it.get(null) }
        check(type.isInterface) { "no instance of ${type.name}" }
        return standIns.getOrPut(type) {
            Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { proxy, method, args ->
                when (method.name) {
                    "equals" -> proxy === args?.get(0)
                    "hashCode" -> System.identityHashCode(proxy)
                    "toString" -> type.simpleName
                    else -> null
                }
            }
        }
    }

    private val standIns = mutableMapOf<Class<*>, Any>()

    private fun isObject(type: Class<*>): Boolean = type.declaredFields.any { it.name == "INSTANCE" && Modifier.isStatic(it.modifiers) }

    private fun isDataClass(type: Class<*>): Boolean =
        !type.isInterface && !Modifier.isAbstract(type.modifiers) && !type.isSynthetic && !type.isAnonymousClass &&
            type.declaredMethods.any { it.name.startsWith("copy") } && type.declaredMethods.any { it.name.startsWith("component1") }

    /** Every class compiled from this module's main sources: the folder or jar Money was loaded from. */
    private fun moduleClasses(): List<Class<*>> {
        val loader = javaClass.classLoader
        val root = File(Money::class.java.protectionDomain.codeSource.location.toURI())
        val names = if (root.isFile) {
            JarFile(root).use { jar -> jar.entries().asSequence().map { it.name }.toList() }
        } else {
            root.walkTopDown().filter { it.isFile }.map { it.relativeTo(root).invariantSeparatorsPath }.toList()
        }
        return names.filter { it.startsWith(PACKAGE_PATH) && it.endsWith(".class") }
            .map { Class.forName(it.removeSuffix(".class").replace('/', '.'), false, loader) }
    }

    private companion object {
        const val PACKAGE_PATH = "ch/brickinventoryapp/model"
        const val MIN_DATA_CLASSES = 120
        const val MAX_DEPTH = 8
        const val HALF = 0.5
        const val DAY = 86_400L
    }
}
