package ch.brickinventoryapp.buildlogic

import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Project
import org.gradle.api.file.Directory
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.Property
import org.gradle.api.provider.Provider
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputDirectory
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction

/** One composable of a Compose compiler report (`*-composables.txt`): its flags, name and unstable parameters. */
internal data class ReportedComposable(val name: String, val restartable: Boolean, val skippable: Boolean, val unstable: List<String>)

/** The composables of a report's text; a header names the flags before `fun`, each parameter line its stability. */
internal fun composablesOf(report: String): List<ReportedComposable> {
    val found = mutableListOf<ReportedComposable>()
    var header: Pair<String, String>? = null
    val unstable = mutableListOf<String>()
    fun close() {
        val (flags, name) = header ?: return
        val words = flags.split(' ')
        found += ReportedComposable(name, "restartable" in words, "skippable" in words, unstable.toList())
        header = null
        unstable.clear()
    }
    for (line in report.lines()) {
        // A composable that is neither restartable nor skippable (a remember helper) starts with `fun` itself.
        val at = if (line.startsWith("fun ")) 0 else line.indexOf(" fun ").let { if (it >= 0) it + 1 else -1 }
        when {
            !line.startsWith(" ") && at >= 0 -> {
                close()
                // Kotlin 2.4's report names the function with its package; the exceptions name it alone.
                header = line.substring(0, at).trim() to line.substring(at + "fun ".length).substringBefore('(').trim().substringAfterLast('.')
                if (line.trimEnd().endsWith(")")) close()
            }
            line.startsWith("  unstable ") -> unstable += line.removePrefix("  unstable ").substringBefore(':').trim()
            line.trim() == ")" -> close()
        }
    }
    close()
    return found
}

/**
 * What a module's report breaks: a restartable composable the runtime cannot skip, and every unstable parameter.
 * [exceptions] are `module Composable.parameter` (or `module Composable` for skipping), `*` matching any part.
 */
internal fun stabilityViolations(module: String, report: String, exceptions: List<String>): List<String> {
    val allowed = exceptions.map { it.substringBefore('#').trim() }.filter { it.isNotEmpty() }
        .map { it.split(Regex("\\s+")) }.filter { it.size >= 2 }
    fun excused(subject: String) = allowed.any { (m, what) -> matches(m, module) && matches(what, subject) }
    return composablesOf(report).flatMap { c ->
        val skip = if (c.restartable && !c.skippable && !excused(c.name)) listOf("$module ${c.name}: not skippable") else emptyList()
        skip + c.unstable.filterNot { excused("${c.name}.$it") }.map { "$module ${c.name}.$it: unstable" }
    }
}

private fun matches(pattern: String, value: String): Boolean =
    Regex(pattern.split('*').joinToString(".*") { Regex.escape(it) }).matches(value)

/**
 * Reads the Compose compiler's reports of a feature module (written with `-PcomposeCompilerReports=true`) and
 * fails on an unstable parameter or a composable that cannot be skipped, unless config/compose-stability-exceptions.txt
 * names it with its reason. Unstable parameters make every recomposition of a list redraw each row.
 */
abstract class ComposeStabilityCheck : DefaultTask() {
    @get:Input abstract val module: Property<String>

    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) abstract val reports: DirectoryProperty

    @get:InputFile @get:PathSensitive(PathSensitivity.RELATIVE) abstract val exceptions: RegularFileProperty

    @TaskAction
    fun check() {
        // Older Compose compilers put the variant into the name; the one in Kotlin 2.4 names the module only.
        val all = reports.get().asFile.listFiles { f -> f.name.endsWith("-composables.txt") }.orEmpty().toList()
        val files = all.filter { "release" in it.name }.ifEmpty { all }
        if (files.isEmpty()) throw GradleException("${module.get()}: no Compose compiler report; run with -PcomposeCompilerReports=true")
        val allowed = exceptions.get().asFile.readLines()
        val violations = files.flatMap { stabilityViolations(module.get(), it.readText(), allowed) }
        if (violations.isNotEmpty()) throw GradleException("Compose stability:\n  " + violations.joinToString("\n  "))
    }
}

/** Registers `composeStabilityCheck` in a feature module; it reads the reports its release compilation writes. */
internal fun Project.composeStabilityCheck(out: Provider<Directory>) {
    if (!name.startsWith("feature-")) return
    tasks.register("composeStabilityCheck", ComposeStabilityCheck::class.java) { t ->
        t.group = "verification"
        t.description = "Fails on unstable parameters and non-skippable composables (config/compose-stability-exceptions.txt)."
        t.module.set(name)
        t.reports.set(out)
        t.exceptions.set(rootProject.layout.projectDirectory.file("config/compose-stability-exceptions.txt"))
        t.dependsOn("compileReleaseKotlin")
    }
}
