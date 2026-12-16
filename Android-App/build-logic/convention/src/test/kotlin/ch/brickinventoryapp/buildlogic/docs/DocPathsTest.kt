package ch.brickinventoryapp.buildlogic.docs

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Table test of the document check: each row is a sentence of a document and what stays unresolved.
 *
 * Counter-checks (each alone, this test red on the named row):
 *   matchesPath with `file.endsWith(token)` instead of "/$token" → "a path that only ends like the file";
 *   test classes from main too → "a test name of a main class"; `...` not expanded → "a path with an ellipsis";
 *   undescribedModules returning emptyList() → "every included module has a table row" red on `feature-share`;
 *   misplacedNames without the `owners.any { it in named }` exception → "a type named in another module's row" red
 *   on the row that names its module; without `module in owners` red on every row.
 */
class DocPathsTest {

    private val files = listOf(
        "core-auth/src/main/java/ch/brickinventoryapp/auth/KeyBinding.kt",
        "core-auth/src/test/java/ch/brickinventoryapp/auth/KeyBindingTest.kt",
        "core-ui/src/main/java/ch/brickinventoryapp/ui/components/StrongBox.kt",
        "core-ui/src/main/java/ch/brickinventoryapp/ui/components/MainTest.kt",
        "build-logic/convention/src/test/kotlin/ch/brickinventoryapp/buildlogic/edges/ModuleEdgesTest.kt",
        "tools/manifest-check.test.js",
    )

    @Test
    fun `every named file and test resolves, or is reported`() {
        val rows = listOf(
            "a path that ends a file" to ("`auth/KeyBinding.kt`" to emptyList()),
            "a path in the wrong module" to ("`ui/components/KeyBinding.kt`" to listOf("ui/components/KeyBinding.kt")),
            "a path that only ends like the file" to ("`Box.kt`" to listOf("Box.kt")),
            "a test that exists" to ("Test: `KeyBindingTest`" to emptyList()),
            "a test that is gone" to ("Tests: `KeyBindingTest`, `StrongBoxFirstTest`" to listOf("StrongBoxFirstTest")),
            "a test name of a main class" to ("`MainTest`" to listOf("MainTest")),
            "a path with an ellipsis" to ("`build-logic/convention/src/test/.../ModuleEdgesTest.kt`" to emptyList()),
            "a tool" to ("`tools/manifest-check.test.js`, `tools/gone.py`" to listOf("tools/gone.py")),
            "other code is no name" to ("`StepAction.lockWithoutKey`, `moduleEdgesCheck`, `Load<T>`" to emptyList()),
        )
        val wrong = rows.mapNotNull { (name, row) ->
            val found = DocPaths.unresolved(row.first, files)
            if (found == row.second) null else "$name: expected ${row.second}, found $found"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun `every included module has a table row`() {
        val settings = """
            includeBuild("build-logic")
            include(":core-model")
            include(":feature-share")
            include(":baselineprofile")
        """.trimIndent()
        val modules = """
            | Modul | Paketstamm | Inhalt |
            | --- | --- | --- |
            | `core-model` | `ch.brickinventoryapp.model` | Fachtypen |
            | `baselineprofile` | `ch.brickinventoryapp.baselineprofile` | Profil |
            Nur im Text: `feature-share`.
        """.trimIndent()
        assertEquals(listOf("feature-share"), DocPaths.undescribedModules(settings, modules))
    }

    @Test
    fun `a type named in another module's row is reported unless the row names its module`() {
        val declared = mapOf(
            "KeyBinding" to setOf("core-auth"),
            "SharesViewModel" to setOf("feature-account"),
            "Outcome" to setOf("core-model"),
        )
        val modules = """
            | Modul | Paketstamm | Inhalt |
            | --- | --- | --- |
            | `core-auth` | `ch.brickinventoryapp.auth` | Schlüssel (`KeyBinding`), `Unbekannt` |
            | `feature-share` | `ch.brickinventoryapp.share` | Freigaben (`SharesViewModel`) |
            | `core-data` | `ch.brickinventoryapp.data` | Abrufhelfer; `Outcome` liegt in `core-model` |
            Im Text: `SharesViewModel` unter keinem Modul.
        """.trimIndent()
        assertEquals(
            listOf("SharesViewModel (feature-share, declared in feature-account)"),
            DocPaths.misplacedNames(modules, declared)
        )
        assertEquals(setOf("A", "B", "C"), DocPaths.declaredTypes("class A\ninternal interface B { object C }\nfun d() = Unit"))
    }
}
