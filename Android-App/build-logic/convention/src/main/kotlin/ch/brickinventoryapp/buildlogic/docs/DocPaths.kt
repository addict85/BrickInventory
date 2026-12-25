package ch.brickinventoryapp.buildlogic.docs

/**
 * What INVARIANTS.md (and its German version) and docs/MODULES.md name in backticks must exist: a `….kt`
 * path ends a source file's path, a `…Test` is a test class, a `tools/…` file lies there, and a type named in
 * a module's row of the module table lies in that module. A rule whose file was moved otherwise points nowhere, and nobody
 * notices until they need it.
 */
object DocPaths {
    private val TOKEN = Regex("`([^`\\n]+)`")
    private val KOTLIN_PATH = Regex("""^[\w./-]+\.kt$""")
    private val TEST_NAME = Regex("""^[A-Z]\w*Test$""")
    private val TOOL = Regex("""^tools/[\w./-]+$""")

    /**
     * The names in [text] that resolve to nothing. [files] are the project's files relative to its root,
     * with `/` as separator; `…` or `...` in a path stands for any directories.
     */
    fun unresolved(text: String, files: List<String>): List<String> {
        val testClasses = files.filter { "/src/test" in it || "/src/androidTest" in it || "/src/testFixtures" in it }
            .map { it.substringAfterLast('/').substringBeforeLast('.') }.toSet()
        return TOKEN.findAll(text).map { it.groupValues[1].trim() }.distinct().filter { token ->
            when {
                KOTLIN_PATH.matches(token.replace("…", "...")) -> !files.any { matchesPath(it, token) }
                TEST_NAME.matches(token) -> token !in testClasses
                TOOL.matches(token) -> token !in files
                else -> false
            }
        }.toList()
    }

    private val INCLUDE = Regex("""^\s*include\("\:([\w-]+)"\)""", RegexOption.MULTILINE)
    private val TABLE_ROW = Regex("""^\| `([\w-]+)` \|""", RegexOption.MULTILINE)

    /**
     * The modules [settings] includes that have no row in the module table of [modules]: a module
     * nobody describes has no stated responsibility, and its neighbours grow into it.
     */
    fun undescribedModules(settings: String, modules: String): List<String> {
        val rows = TABLE_ROW.findAll(modules).map { it.groupValues[1] }.toSet()
        return INCLUDE.findAll(settings).map { it.groupValues[1] }.filter { it !in rows }.toList()
    }

    private val TYPE_NAME = Regex("""^[A-Z][A-Za-z0-9]*$""")
    private val DECLARATION = Regex("""\b(?:class|interface|object|typealias)\s+([A-Z]\w*)""")

    /** The type names declared in a main source [text]; [misplacedNames] maps them to their modules. */
    fun declaredTypes(text: String): Set<String> = DECLARATION.findAll(text).map { it.groupValues[1] }.toSet()

    /**
     * Types the module table of [modules] names in a module's row although [declared] (type → modules declaring it)
     * puts them elsewhere, unless the row also names that module: whoever reads the row looks in the wrong module.
     */
    fun misplacedNames(modules: String, declared: Map<String, Set<String>>): List<String> =
        TABLE_ROW.findAll(modules).flatMap { row ->
            val module = row.groupValues[1]
            val line = modules.substring(row.range.first).substringBefore('\n')
            val named = TOKEN.findAll(line).map { it.groupValues[1].trim() }.toList()
            named.filter { TYPE_NAME.matches(it) && !TEST_NAME.matches(it) }.distinct().mapNotNull { type ->
                val owners = declared[type].orEmpty()
                val described = owners.isEmpty() || module in owners || owners.any { it in named }
                if (described) null else "$type ($module, declared in ${owners.sorted().joinToString()})"
            }
        }.toList()

    private fun matchesPath(file: String, token: String): Boolean {
        val parts = token.replace("…", "...").split("/.../", "...")
        if (parts.size == 1) return file == token || file.endsWith("/$token")
        val pattern = parts.joinToString("/(?:.*/)?") { Regex.escape(it.trim('/')) }
        return Regex("(?:^|.*/)$pattern$").matches(file)
    }
}
