package ch.brickinventoryapp.buildlogic

import ch.brickinventoryapp.detektrules.RulesJar
import org.gradle.api.DefaultTask
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.artifacts.Configuration
import org.gradle.api.file.FileCollection
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.tasks.Classpath
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.Internal
import org.gradle.api.tasks.Optional
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.TaskAction
import org.gradle.api.tasks.JavaExec
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.process.CommandLineArgumentProvider
import java.io.File

/**
 * `detekt` checks main, test and testFixtures against config/detekt/detekt.yml, failing on anything not in the empty
 * baseline. Command line, not the plugin: that cannot hook into AGP 9's built-in Kotlin. ktlint tasks share the settings.
 */
class DetektConvention : Plugin<Project> {
    override fun apply(target: Project) {
        val version = target.libs.findVersion("detekt").get().requiredVersion
        val tool = detektConfiguration(target, "detektTool")
        val ruleset = detektConfiguration(target, "detektRules")
        target.dependencies.add(tool.name, "io.gitlab.arturbosch.detekt:detekt-cli:$version")
        target.dependencies.add(ruleset.name, "io.gitlab.arturbosch.detekt:detekt-formatting:$version")
        // The project's structure rules (build-logic/detekt-rules) beside the formatting rules.
        val plugins = target.files(ruleset, RulesJar.file)

        val sources = target.files(
            listOf("src/main/java", "src/main/kotlin", "src/debug/java", "src/test/java", "src/test/kotlin", "src/testFixtures/java").map { target.file(it) },
        ).filter { it.isDirectory }
        val report = target.layout.buildDirectory.file("reports/detekt/detekt.txt")
        val rules = target.rootDir.resolve("config/detekt/detekt.yml")
        // A module's own boundary (core-ui: no Keystore, no biometrics) comes after the shared file and wins.
        val moduleRules = target.rootDir.resolve("config/detekt/modules/${target.name}.yml").takeIf { it.isFile }
        val baseline = target.rootDir.resolve("config/detekt/baseline.xml")
        // StableModelValues checks what compose-stability.conf declares stable; the conf stays the one list.
        val stabilityRules = target.layout.buildDirectory.file("detekt/stability.yml").get().asFile
        val stability = target.tasks.register("detektStabilityConfig", StabilityConfig::class.java) { task ->
            task.conf.set(target.rootDir.resolve("config/compose-stability.conf"))
            task.output.set(stabilityRules)
        }
        val detekt = target.tasks.register("detekt", JavaExec::class.java) { task ->
            task.dependsOn(stability)
            task.group = "verification"
            task.description = "Checks the Kotlin code with detekt (rules: config/detekt/detekt.yml)."
            task.classpath = tool
            task.mainClass.set("io.gitlab.arturbosch.detekt.cli.Main")
            task.argumentProviders.add(
                DetektArguments(
                    sources, listOfNotNull(rules, stabilityRules, moduleRules), baseline, plugins, report.map { it.asFile },
                    target.providers.gradleProperty("detektAutoCorrect").isPresent,
                    target.providers.gradleProperty("detektNewBaseline").map { File(it, target.name + ".xml").absolutePath }.orNull,
                ),
            )
            task.outputs.file(report)
            // Without source folders (a module of resources only) detekt would otherwise read the whole module including build/.
            task.onlyIf("the module has Kotlin sources") { !sources.isEmpty }
        }
        target.tasks.matching { it.name == "check" }.configureEach { it.dependsOn(detekt) }

        // ktlint-only.yml switches every other rule set off; the formatting settings stay in detekt.yml.
        val formattingOnly = listOf(rules, target.rootDir.resolve("config/detekt/ktlint-only.yml"))
        for ((name, fix) in listOf("ktlintCheck" to false, "ktlintFormat" to true)) {
            val ktlintReport = target.layout.buildDirectory.file("reports/ktlint/$name.txt")
            target.tasks.register(name, JavaExec::class.java) { task ->
                task.group = if (fix) "formatting" else "verification"
                task.description = if (fix) "Formats the Kotlin code with ktlint." else "Checks the formatting with ktlint."
                task.classpath = tool
                task.mainClass.set("io.gitlab.arturbosch.detekt.cli.Main")
                task.argumentProviders.add(DetektArguments(sources, formattingOnly, baseline, plugins, ktlintReport.map { it.asFile }, fix, null))
                task.outputs.file(ktlintReport)
                if (fix) task.outputs.upToDateWhen { false }
                task.onlyIf("the module has Kotlin sources") { !sources.isEmpty }
            }
        }
    }

    /**
     * detekt 1.23 brings its compiler as a library and only runs with the Kotlin
     * version it is built against; the catalog names it (detektKotlin) so that no
     * other Kotlin in the build raises it.
     */
    private fun detektConfiguration(target: Project, name: String): Configuration {
        val kotlin = target.libs.findVersion("detektKotlin").get().requiredVersion
        return target.configurations.create(name) { configuration ->
            configuration.isCanBeConsumed = false
            configuration.resolutionStrategy.eachDependency { dependency ->
                if (dependency.requested.group == "org.jetbrains.kotlin") dependency.useVersion(kotlin)
            }
        }
    }
}

/** compose-stability.conf's lines as the `entries` of StableModelValues, a config file detekt merges in. */
abstract class StabilityConfig : DefaultTask() {
    @get:InputFile @get:PathSensitive(PathSensitivity.NONE)
    abstract val conf: RegularFileProperty

    @get:OutputFile
    abstract val output: RegularFileProperty

    @TaskAction
    fun write() {
        val entries = conf.get().asFile.readLines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("//") }
        output.get().asFile.writeText(
            "brickinventory:\n  StableModelValues:\n    entries:\n" + entries.joinToString("") { "      - '$it'\n" },
        )
    }
}

/** The command line of detekt; the fields are at the same time the task's inputs. */
internal class DetektArguments(
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) val sources: FileCollection,
    @get:InputFiles @get:PathSensitive(PathSensitivity.NONE) val rules: List<File>,
    @get:InputFile @get:PathSensitive(PathSensitivity.NONE) val baseline: File,
    @get:Classpath val ruleset: FileCollection,
    @get:Internal val report: org.gradle.api.provider.Provider<File>,
    /** `-PdetektAutoCorrect`: let the formatting rules (import order) rewrite the files instead of only reporting. */
    @get:Input val autoCorrect: Boolean,
    /** `-PdetektNewBaseline=<dir>`: write this module's findings as a baseline there, to merge by hand. */
    @get:Input @get:Optional val newBaseline: String?,
) : CommandLineArgumentProvider {
    override fun asArguments(): Iterable<String> = listOf(
        "--input", sources.files.joinToString(",") { it.absolutePath },
        // With several files the later one wins.
        "--config", rules.joinToString(",") { it.absolutePath },
        "--build-upon-default-config",
        "--baseline", newBaseline ?: baseline.absolutePath,
        "--plugins", ruleset.files.joinToString(",") { it.absolutePath },
        "--report", "txt:" + report.get().absolutePath,
    ) + (if (autoCorrect) listOf("--auto-correct") else emptyList()) +
        (if (newBaseline != null) listOf("--create-baseline") else emptyList())
}
