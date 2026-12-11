package ch.brickinventoryapp.buildlogic

import ch.brickinventoryapp.buildlogic.edges.ModuleEdge
import ch.brickinventoryapp.buildlogic.edges.ModuleEdges
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Project
import org.gradle.api.artifacts.ProjectDependency
import org.gradle.api.provider.ListProperty
import org.gradle.api.provider.Property
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.TaskAction

/**
 * Checks the module edges and the package stem of a module against [ModuleEdges]. Gradle only aborts
 * on a cycle, not on an edge in the wrong direction; this task hangs on `check`
 * and runs in CI for all modules. The edges themselves are still added by the module script.
 */
abstract class ModuleEdgesCheck : DefaultTask() {
    @get:Input abstract val module: Property<String>

    /** Per edge „configuration target“, without a leading colon. */
    @get:Input abstract val edges: ListProperty<String>

    /** The package roots of every source set, as `<set>/<name>` (see [ModuleEdges.packageViolations]). */
    @get:Input abstract val packageRoots: ListProperty<String>

    /** The ViewModel classes declared in the main sources (checked for core-state only). */
    @get:Input abstract val viewModels: ListProperty<String>

    @TaskAction
    fun check() {
        val all = edges.get().map { val (configuration, after) = it.split(" "); ModuleEdge(module.get(), configuration, after) }
        val violations = ModuleEdges.violations(all) + ModuleEdges.packageViolations(module.get(), packageRoots.get()) +
            if (module.get() == "core-state") ModuleEdges.stateViewModelViolations(viewModels.get()) else emptyList()
        if (violations.isNotEmpty()) throw GradleException("module edges violated:\n  " + violations.joinToString("\n  "))
    }
}

/** Registers `moduleEdgesCheck` and hangs it on `check`; it reads the edges only when the task graph is built. */
internal fun Project.moduleEdgesCheck() {
    val task = tasks.register("moduleEdgesCheck", ModuleEdgesCheck::class.java) { t ->
        t.group = "verification"
        t.description = "Checks that the module only depends on allowed modules and keeps its package stem (buildlogic/edges/ModuleEdges.kt)."
        t.module.set(name)
        t.edges.set(provider {
            // Kover adds each module to its own kover configuration to merge the report; a
            // module on itself is no edge between modules.
            configurations.flatMap { c ->
                c.dependencies.withType(ProjectDependency::class.java).filter { it.path != path }
                    .map { "${c.name} ${it.path.removePrefix(":")}" }
            }.distinct()
        })
        t.packageRoots.set(provider {
            file("src").listFiles().orEmpty().flatMap { set ->
                listOf("java", "kotlin").flatMap { language ->
                    set.resolve("$language/ch/brickinventoryapp").listFiles().orEmpty().map { "${set.name}/$language/ch/brickinventoryapp/${it.name}" }
                }
            }.sorted()
        })
    }
    // Without this the allow-list in ModuleEdges.stateViewModels was only ever checked against itself.
    task.configure { t ->
        t.viewModels.set(provider {
            file("src/main").walkTopDown().filter { it.isFile && it.extension == "kt" }
                .flatMap { VIEW_MODEL.findAll(it.readText()).map { m -> m.groupValues[1] } }.toList().sorted()
        })
    }
    tasks.matching { it.name == "check" }.configureEach { it.dependsOn(task) }
}

private val VIEW_MODEL = Regex("""\bclass\s+(\w+ViewModel)\b""")
