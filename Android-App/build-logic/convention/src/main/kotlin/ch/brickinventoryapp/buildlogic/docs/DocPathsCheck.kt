package ch.brickinventoryapp.buildlogic.docs

import ch.brickinventoryapp.buildlogic.text.SwissQuotesCheck
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.provider.Property
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import java.io.File

/** Fails when a document names a file or test that does not exist ([DocPaths]). */
abstract class DocPathsCheck : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val documents: ConfigurableFileCollection

    /** The project root whose files the names must resolve to; walked when the task runs. */
    @get:Input abstract val root: Property<String>

    @TaskAction
    fun check() {
        val base = File(root.get())
        val files = base.walkTopDown()
            .onEnter { it == base || (it.name != "build" && !it.name.startsWith(".")) }
            .filter { it.isFile }
            .map { it.relativeTo(base).invariantSeparatorsPath }
            .toList()
        val named = documents.files.sortedBy { it.name }.flatMap { doc ->
            DocPaths.unresolved(doc.readText(), files).map { "${doc.name}: `$it`" }
        }
        val modulesDoc = documents.files.firstOrNull { it.name == "MODULES.md" }
        val undescribed = modulesDoc?.let { DocPaths.undescribedModules(File(base, "settings.gradle.kts").readText(), it.readText()) }
            .orEmpty().map { "MODULES.md: no table row for module `$it`" }
        val declared = mutableMapOf<String, MutableSet<String>>()
        files.filter { "/src/main/" in it && it.endsWith(".kt") }.forEach { path ->
            val module = path.substringBefore('/')
            DocPaths.declaredTypes(File(base, path).readText()).forEach { declared.getOrPut(it) { mutableSetOf() } += module }
        }
        val misplaced = modulesDoc?.let { DocPaths.misplacedNames(it.readText(), declared) }
            .orEmpty().map { "MODULES.md: `$it`" }
        val wrong = named + undescribed + misplaced
        if (wrong.isNotEmpty()) throw GradleException("docs out of step with the code:\n  " + wrong.joinToString("\n  "))
    }
}

/** The root project's checks: `docPathsCheck` and `swissQuotesCheck`, run with `moduleEdgesCheck` (CLAUDE.md, CI). */
class RootConvention : Plugin<Project> {
    override fun apply(target: Project) {
        val root = target.rootDir
        val check = target.tasks.register("docPathsCheck", DocPathsCheck::class.java) { t ->
            t.group = "verification"
            t.description = "Resolves every file and test named in INVARIANTS.md, INVARIANTEN.md and docs/MODULES.md; " +
                "every module has a table row, every type a row names lies in that module."
            // Both language versions: a path that only the German one still names would point nowhere unnoticed.
            t.documents.from(target.file("INVARIANTS.md"), target.file("INVARIANTEN.md"), target.file("docs/MODULES.md"))
            t.root.set(root.path)
            // New or moved files change the answer without touching the documents.
            t.outputs.upToDateWhen { false }
        }
        val quotes = target.tasks.register("swissQuotesCheck", SwissQuotesCheck::class.java) { t ->
            t.group = "verification"
            t.description = "German resource texts use «» and ‹›, as the web app does."
            t.resources.from(target.fileTree(root) { it.include("*/src/*/res/values-de*/*.xml") })
        }
        target.tasks.matching { it.name == "moduleEdgesCheck" }.configureEach { it.dependsOn(check, quotes) }
    }
}
