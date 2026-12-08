package ch.brickinventoryapp.buildlogic.docs

/**
 * What INVARIANTEN.md and docs/MODULES.md name in backticks must exist: a `….kt` path ends a source
 * file's path, a `…Test` is a test class, a `tools/…` file lies there. A rule whose file was moved
 * otherwise points nowhere, and nobody notices until they need it.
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

    private fun matchesPath(file: String, token: String): Boolean {
        val parts = token.replace("…", "...").split("/.../", "...")
        if (parts.size == 1) return file == token || file.endsWith("/$token")
        val pattern = parts.joinToString("/(?:.*/)?") { Regex.escape(it.trim('/')) }
        return Regex("(?:^|.*/)$pattern$").matches(file)
    }
}
