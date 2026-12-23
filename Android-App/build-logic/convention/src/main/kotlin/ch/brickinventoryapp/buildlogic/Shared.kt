package ch.brickinventoryapp.buildlogic

import com.android.build.api.dsl.ApplicationExtension
import com.android.build.api.dsl.BuildFeatures
import com.android.build.api.dsl.CompileOptions
import com.android.build.api.dsl.LibraryExtension
import com.android.build.api.dsl.TestOptions
import org.gradle.api.JavaVersion
import org.gradle.api.Project
import org.gradle.api.artifacts.VersionCatalog
import org.gradle.api.artifacts.VersionCatalogsExtension
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.tasks.KotlinJvmCompile

internal val Project.libs: VersionCatalog
    get() = extensions.getByType(VersionCatalogsExtension::class.java).named("libs")

/** Plugin IDs come from the catalog so that they do not stand in two places. */
internal fun Project.pluginFromCatalog(alias: String) {
    pluginManager.apply(libs.findPlugin(alias).get().get().pluginId)
}

internal fun Project.library(configuration: String, alias: String) {
    dependencies.add(configuration, libs.findLibrary(alias).get())
}

/**
 * Guava comes into the app only indirectly. A constraint instead of force: it raises
 * an older version but adds Guava to no module that does not need it.
 */
internal fun Project.guavaAtLeast() {
    val version = libs.findVersion("guavaAtLeast").get().requiredVersion
    dependencies.constraints.add("implementation", "com.google.guava:guava:$version")
}

/**
 * Robolectric and ML Kit bring protobuf-javalite 3.19.1 and jsoup 1.15.1 onto the test classpaths; both have
 * fixed CVEs that Trivy reports from the lockfile. Test fixtures and device tests take Robolectric too (core-ui's
 * photo studio), so the floors hold there as well. Only test classpaths, so the APK is untouched.
 */
internal fun Project.testLibrariesAtLeast() {
    val floors = listOf("protobufJavaliteAtLeast", "jsoupAtLeast").map { libs.findLibrary(it).get().get() }
    configurations.matching { it.name in TEST_BUCKETS }.configureEach { bucket ->
        for (bib in floors) {
            dependencies.constraints.add(bucket.name, "${bib.module}:${bib.versionConstraint.requiredVersion}")
        }
    }
}

private val TEST_BUCKETS = setOf("testImplementation", "testFixturesImplementation", "androidTestImplementation")

/**
 * Lean modules would fall back to androidx versions missing from the checksum list (arch-core, tracing, emoji2,
 * activity-ktx, concurrent-futures, appcompat-resources); constraints raise them to the app's. Not activity
 * itself: that would pull lifecycle 2.6.1 into modules on activity 1.5.1.
 */
internal fun Project.androidxAtLeast() {
    for (alias in listOf("androidx.arch.core.common", "androidx.arch.core.runtime", "androidx.tracing",
        "androidx.emoji2", "androidx.emoji2.views.helper", "androidx.activity.ktx", "androidx.concurrent.futures",
        "androidx.appcompat.resources")) {
        val bib = libs.findLibrary(alias).get().get()
        dependencies.constraints.add("implementation", "${bib.module}:${bib.versionConstraint.requiredVersion}")
    }
}

/**
 * What a module compiles against and ships is pinned in its gradle.lockfile: a version
 * that changes behind the catalog (a transitive raise, a dynamic range) fails the build
 * instead of slipping in. Renew after a change: `./gradlew resolveLockedClasspaths --write-locks`.
 */
internal fun Project.lockClasspaths() {
    val locked = { name: String -> name.endsWith("CompileClasspath") || name.endsWith("RuntimeClasspath") }
    configurations.configureEach { c ->
        if (locked(c.name)) c.resolutionStrategy.activateDependencyLocking()
    }
    tasks.register("resolveLockedClasspaths") { task ->
        task.group = "verification"
        task.description = "Resolves every locked classpath; with --write-locks it writes gradle.lockfile."
        task.notCompatibleWithConfigurationCache("resolves configurations at execution time")
        task.doLast {
            project.configurations.filter { it.isCanBeResolved && locked(it.name) }
                .forEach { it.incoming.resolutionResult.allDependencies }
        }
    }
}

internal fun Project.group(configuration: String, alias: String) {
    dependencies.add(configuration, libs.findBundle(alias).get())
}

/** What app and library configure the same, independent of their extension. */
internal class AndroidParts(
    val compileOptions: CompileOptions,
    val testOptions: TestOptions,
    val buildFeatures: BuildFeatures,
)

/**
 * Runs as soon as the module's Android plugin is applied. That way the
 * conventions do not depend on the order in the plugins block, and
 * `implementation` or `ksp` exist when they add dependencies.
 */
internal fun Project.atAndroid(action: (AndroidParts) -> Unit) {
    pluginManager.withPlugin("com.android.application") {
        val android = extensions.getByType(ApplicationExtension::class.java)
        action(AndroidParts(android.compileOptions, android.testOptions, android.buildFeatures))
    }
    pluginManager.withPlugin("com.android.library") {
        val android = extensions.getByType(LibraryExtension::class.java)
        action(AndroidParts(android.compileOptions, android.testOptions, android.buildFeatures))
    }
}

/** Java and Kotlin at 17, matching CI's JDK (android.yml). */
internal fun Project.java17(compileOptions: CompileOptions) {
    compileOptions.sourceCompatibility = JavaVersion.VERSION_17
    compileOptions.targetCompatibility = JavaVersion.VERSION_17
    tasks.withType(KotlinJvmCompile::class.java).configureEach {
        it.compilerOptions.jvmTarget.set(JvmTarget.JVM_17)
    }
    warningsAsErrors()
}

/**
 * A compiler warning fails the build: in a log of hundreds of lines nobody reads a new one, and the
 * build cache hides it on the next run. A warning that must stay is suppressed at its line, with a reason.
 */
internal fun Project.warningsAsErrors() {
    tasks.withType(KotlinJvmCompile::class.java).configureEach { it.compilerOptions.allWarningsAsErrors.set(true) }
}
