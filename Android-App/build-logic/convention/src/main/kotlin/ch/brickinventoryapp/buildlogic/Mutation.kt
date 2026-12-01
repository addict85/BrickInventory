package ch.brickinventoryapp.buildlogic

import org.gradle.api.GradleException
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.provider.ListProperty
import org.gradle.api.provider.Property
import org.gradle.api.tasks.JavaExec
import org.gradle.api.tasks.testing.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/** What `./gradlew <module>:pitest` mutates and how many killed mutants it demands. */
abstract class MutationExtension {
    /** Packages under test, e.g. `ch.brickinventoryapp.security.*`. */
    abstract val targetClasses: ListProperty<String>

    /** Test classes pitest must not run, e.g. Robolectric tests (they load their own class loader). */
    abstract val excludedTests: ListProperty<String>

    /** The run fails below this test strength: killed among the covered mutants (percent). */
    abstract val threshold: Property<Int>
}

/**
 * Mutation testing (pitest) for the security modules: it breaks the code in many small ways and
 * the unit tests must notice each one. Replaces most hand-written counter-check patches, which broke
 * whenever the code they patched was refactored. gradle-pitest-plugin needs the java plugin, which an
 * Android library lacks, so pitest runs as a JavaExec on the classpath of testDebugUnitTest.
 */
/**
 * One line per module for the CI summary ($GITHUB_STEP_SUMMARY), else the log. Here rather than in a
 * script beside the workflow: the run that writes the report also reads it, so a run without a report
 * cannot pass as a score. Test strength (killed among covered) is what the threshold demands.
 */
internal fun summarize(module: String, report: File) {
    if (!report.isFile) throw GradleException("$module: no pitest report ($report)")
    val mutations = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(report).getElementsByTagName("mutation")
    val all = (0 until mutations.length).map { mutations.item(it) as Element }
    val killed = all.count { it.getAttribute("detected") == "true" }
    val covered = all.count { it.getAttribute("status") != "NO_COVERAGE" }
    val line = "| $module | $killed | $covered | ${all.size} | ${100 * killed / maxOf(covered, 1)} % | ${100 * killed / maxOf(all.size, 1)} % |"
    val summary = System.getenv("GITHUB_STEP_SUMMARY")?.let(::File)
    if (summary == null) {
        println("pitest $line")
        return
    }
    if (summary.length() == 0L || !summary.readText().contains("| Modul | getötet |")) {
        summary.appendText("| Modul | getötet | erreicht | Mutanten | Teststärke | Punktzahl |\n|---|---:|---:|---:|---:|---:|\n")
    }
    summary.appendText(line + "\n")
}

class MutationConvention : Plugin<Project> {
    override fun apply(target: Project) {
        val ext = target.extensions.create("mutation", MutationExtension::class.java)
        ext.excludedTests.convention(emptyList())
        val tool = target.configurations.create("pitest")
        target.library("pitest", "pitest-commandline")
        val report = target.layout.buildDirectory.dir("reports/pitest")
        val sources = target.layout.projectDirectory.dir("src/main/java").asFile.path
        val targets = ext.targetClasses
        val excluded = ext.excludedTests
        val threshold = ext.threshold
        val kotlinClasses = target.layout.buildDirectory.dir("intermediates/built_in_kotlinc/debug/compileDebugKotlin/classes")
        // AGP registers testDebugUnitTest after the plugins are applied.
        target.afterEvaluate { project ->
            val testClasspath = project.files(project.tasks.named("testDebugUnitTest", Test::class.java).map { it.classpath })
            project.tasks.register("pitest", JavaExec::class.java) { task ->
                task.group = "verification"
                task.description = "Mutation testing of the module's security code; red below mutation.threshold."
                task.classpath = tool + testClasspath
                task.mainClass.set("org.pitest.mutationtest.commandline.MutationCoverageReport")
                task.inputs.files(testClasspath)
                task.inputs.property("threshold", threshold)
                task.inputs.property("targets", targets)
                task.outputs.dir(report)
                task.argumentProviders.add {
                    // Only the module's own compiled classes are mutated (the unit tests see them as a jar).
                    val own = listOf(kotlinClasses.get().asFile).filter { it.isDirectory }
                    // An empty option would swallow the next argument as its value.
                    val skip = excluded.get().takeIf { it.isNotEmpty() }?.let { listOf("--excludedTestClasses=${it.joinToString(",")}") }
                    listOf(
                        "--targetClasses=${targets.get().joinToString(",")}",
                        "--excludedClasses=*Test,*Test\$*,*_Factory,*_MembersInjector,Hilt_*,*Module,*Module\$*",
                        "--mutableCodePaths=${own.joinToString(",")}",
                        // Every test of the module, whatever package it sits in.
                        "--targetTests=ch.brickinventoryapp.*Test",
                        "--classPath=${(own + testClasspath.files).joinToString(",")}",
                        "--sourceDirs=$sources",
                        "--reportDir=${report.get().asFile.path}",
                        "--outputFormats=XML,HTML",
                        "--timestampedReports=false",
                        "--threads=2",
                        // Kotlin's null checks and their messages are compiler output, not our logic.
                        "--avoidCallsTo=kotlin.jvm.internal.Intrinsics",
                        // Share killed among the mutants a test of this module reaches; code only
                        // exercised from other modules (core-data) shows as no coverage instead.
                        "--testStrengthThreshold=${threshold.get()}",
                    ) + skip.orEmpty()
                }
                val module = project.name
                task.doLast { summarize(module, report.get().asFile.resolve("mutations.xml")) }
            }
        }
    }
}
