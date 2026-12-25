package ch.brickinventoryapp.buildlogic

import org.gradle.api.GradleException
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.provider.ListProperty
import org.gradle.api.provider.Property
import org.gradle.api.tasks.JavaExec
import org.gradle.api.tasks.testing.Test
import org.jetbrains.kotlin.gradle.tasks.KotlinJvmCompile
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/** What `./gradlew <module>:pitest` mutates and how many killed mutants it demands. */
abstract class MutationExtension {
    /** Packages under test, e.g. `ch.brickinventoryapp.security.*`. */
    abstract val targetClasses: ListProperty<String>

    /** Test classes pitest must not run, e.g. Robolectric tests (they load their own class loader). */
    abstract val excludedTests: ListProperty<String>

    /** Tests pitest runs; default every test of the module. A module whose tests are mostly Robolectric names its JVM tests. */
    abstract val targetTests: ListProperty<String>

    /** Classes inside [targetClasses] that stay unmutated, e.g. WorkManager workers that only run on a device. */
    abstract val excludedClasses: ListProperty<String>

    /** The run fails below this test strength: killed among the covered mutants (percent). */
    abstract val threshold: Property<Int>

    /** Source files (e.g. `TrustDecision.kt`) whose every mutant must be killed, uncovered ones included. */
    abstract val fullyKilled: ListProperty<String>
}

/** One line per module for the CI summary; the run that writes the report also reads it, so a run without a report cannot pass. */
internal fun summarize(module: String, report: File, fullyKilled: List<String> = emptyList()) {
    if (!report.isFile) throw GradleException("$module: no pitest report ($report)")
    val mutations = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(report).getElementsByTagName("mutation")
    val all = (0 until mutations.length).map { mutations.item(it) as Element }
    // No mutant passes every threshold: pitest found none of the module's classes (moved build output, wrong targets).
    if (all.isEmpty()) throw GradleException("$module: pitest created no mutants; check mutation.targetClasses and the classes path")
    for (source in fullyKilled) requireAllKilled(module, source, all)
    val killed = all.count { it.getAttribute("detected") == "true" }
    val covered = all.count { it.getAttribute("status") != "NO_COVERAGE" }
    val line = "| $module | $killed | $covered | ${all.size} | ${100 * killed / maxOf(covered, 1)} % | ${100 * killed / maxOf(all.size, 1)} % |"
    val summary = System.getenv("GITHUB_STEP_SUMMARY")?.let(::File)
    if (summary == null) {
        println("pitest $line")
        return
    }
    if (summary.length() == 0L || !summary.readText().contains("| Module | killed |")) {
        summary.appendText("| Module | killed | covered | mutants | test strength | score |\n|---|---:|---:|---:|---:|---:|\n")
    }
    summary.appendText(line + "\n")
}

private fun Element.text(tag: String): String = getElementsByTagName(tag).item(0)?.textContent.orEmpty()

/** A pure decision table leaves no excuse for a surviving mutant; a file without mutants counts as moved. */
private fun requireAllKilled(module: String, source: String, all: List<Element>) {
    val own = all.filter { it.text("sourceFile") == source }
    if (own.isEmpty()) throw GradleException("$module: no mutants in $source; check mutation.fullyKilled")
    val alive = own.filter { it.getAttribute("detected") != "true" }
    if (alive.isEmpty()) return
    val lines = alive.joinToString("\n") { "  $source:${it.text("lineNumber")} ${it.text("description")} (${it.getAttribute("status")})" }
    throw GradleException("$module: $source must kill every mutant, ${alive.size} of ${own.size} survive:\n$lines")
}

/**
 * Mutation testing (pitest) for the security, data and state modules: the unit tests must notice each small break.
 * pitest runs as a JavaExec on testDebugUnitTest's classpath; the plugin needs the java plugin.
 */
class MutationConvention : Plugin<Project> {
    override fun apply(target: Project) {
        val ext = target.extensions.create("mutation", MutationExtension::class.java)
        ext.excludedTests.convention(emptyList())
        ext.targetTests.convention(listOf("ch.brickinventoryapp.*Test"))
        ext.excludedClasses.convention(emptyList())
        ext.fullyKilled.convention(emptyList())
        val tool = target.configurations.create("pitest")
        target.library("pitest", "pitest-commandline")
        val report = target.layout.buildDirectory.dir("reports/pitest")
        val sources = target.layout.projectDirectory.dir("src/main/java").asFile.path
        val targets = ext.targetClasses
        val excluded = ext.excludedTests
        val tests = ext.targetTests
        val unmutated = ext.excludedClasses
        val threshold = ext.threshold
        val fullyKilled = ext.fullyKilled
        // AGP registers testDebugUnitTest after the plugins are applied. A plain Kotlin module (core-model,
        // core-ui-state) has `test` and `compileKotlin` instead.
        target.afterEvaluate { project ->
            val android = "testDebugUnitTest" in project.tasks.names
            val testTask = if (android) "testDebugUnitTest" else "test"
            val compileTask = if (android) "compileDebugKotlin" else "compileKotlin"
            val testClasspath = project.files(project.tasks.named(testTask, Test::class.java).map { it.classpath })
            // The compiler's own output directory, not a path inside AGP's intermediates that moves between versions.
            val kotlinClasses = project.tasks.named(compileTask, KotlinJvmCompile::class.java).flatMap { it.destinationDirectory }
            project.tasks.register("pitest", JavaExec::class.java) { task ->
                task.group = "verification"
                task.description = "Mutation testing of the module's code; red below mutation.threshold."
                task.classpath = tool + testClasspath
                task.mainClass.set("org.pitest.mutationtest.commandline.MutationCoverageReport")
                task.inputs.files(testClasspath)
                task.inputs.property("threshold", threshold)
                task.inputs.property("targets", targets)
                task.inputs.property("tests", tests)
                task.inputs.property("unmutated", unmutated)
                task.inputs.property("fullyKilled", fullyKilled)
                task.outputs.dir(report)
                task.argumentProviders.add {
                    // Only the module's own compiled classes are mutated (the unit tests see them as a jar).
                    val own = listOf(kotlinClasses.get().asFile).filter { it.isDirectory }
                    // An empty option would swallow the next argument as its value.
                    val skip = excluded.get().takeIf { it.isNotEmpty() }?.let { listOf("--excludedTestClasses=${it.joinToString(",")}") }
                    listOf(
                        "--targetClasses=${targets.get().joinToString(",")}",
                        // `$inlined$` classes hold the bodies of inlined library operators (Flow.map, combine): their
                        // lines are kotlinx.coroutines', not ours, and no test of ours can tell their mutants apart.
                        "--excludedClasses=" + (listOf("*Test", "*Test\$*", "*_Factory", "*_MembersInjector", "Hilt_*", "*Module",
                            "*Module\$*", "*\$inlined\$*") + unmutated.get()).joinToString(","),
                        "--mutableCodePaths=${own.joinToString(",")}",
                        "--targetTests=${tests.get().joinToString(",")}",
                        "--classPath=${(own + testClasspath.files).joinToString(",")}",
                        "--sourceDirs=$sources",
                        "--reportDir=${report.get().asFile.path}",
                        "--outputFormats=XML,HTML",
                        "--timestampedReports=false",
                        "--threads=2",
                        // Kotlin's null checks and the coroutine state machine's throwOnFailure() at every resume point
                        // are compiler output, not our logic.
                        "--avoidCallsTo=kotlin.jvm.internal.Intrinsics,kotlin.ResultKt",
                        // Share killed among the mutants a test of this module reaches; code only
                        // exercised from other modules (core-data) shows as no coverage instead.
                        "--testStrengthThreshold=${threshold.get()}",
                    ) + skip.orEmpty()
                }
                val module = project.name
                task.doLast { summarize(module, report.get().asFile.resolve("mutations.xml"), fullyKilled.get()) }
            }
        }
    }
}
