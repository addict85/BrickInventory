package ch.brickinventoryapp.buildlogic

import ch.brickinventoryapp.buildlogic.edges.ModuleEdges
import com.android.build.api.dsl.ApplicationExtension
import com.android.build.api.dsl.LibraryExtension
import org.gradle.api.GradleException
import org.gradle.api.JavaVersion
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.plugins.JavaPluginExtension
import org.gradle.api.services.BuildService
import org.gradle.api.services.BuildServiceParameters
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.testing.Test
import org.gradle.api.tasks.testing.logging.TestExceptionFormat
import org.jetbrains.kotlin.compose.compiler.gradle.ComposeCompilerGradlePluginExtension
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.tasks.KotlinJvmCompile

// The conventions only set what was the same in several modules. Module edges
// (`project(":…")`) are added by the module's script so that a new edge stands in its
// diff; whether it is allowed is checked by the task moduleEdgesCheck (edges/ModuleEdges.kt).

/** com.android.library with the SDK levels, Java/Kotlin 17, detekt and explicit API mode. */
class AndroidLibraryConvention : Plugin<Project> {
    override fun apply(target: Project) {
        ModuleEdges.androidViolation(target.name)?.let { throw GradleException(it) }
        target.pluginFromCatalog("android.library")
        target.pluginManager.apply(DetektConvention::class.java)
        target.explicitApi()
        target.moduleEdgesCheck()
        val android = target.extensions.getByType(LibraryExtension::class.java)
        android.compileSdk { version = release(Sdk.compileSdk) { minorApiLevel = Sdk.compileSdkMinor } }
        android.defaultConfig.minSdk = Sdk.minSdk
        target.java17(android.compileOptions)
        target.guavaAtLeast()
        target.androidxAtLeast()
        target.testLibrariesAtLeast()
        target.lockClasspaths()
        target.coverage()
    }
}

/**
 * com.android.application with the same levels, targetSdk and detekt; version, signature and APK name (AppRelease.kt),
 * distribution and license report (Distribution.kt, Licenses.kt).
 */
class AndroidApplicationConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.pluginFromCatalog("android.application")
        target.pluginManager.apply(DetektConvention::class.java)
        target.moduleEdgesCheck()
        val android = target.extensions.getByType(ApplicationExtension::class.java)
        android.compileSdk { version = release(Sdk.compileSdk) { minorApiLevel = Sdk.compileSdkMinor } }
        android.defaultConfig.minSdk = Sdk.minSdk
        android.defaultConfig.targetSdk = Sdk.targetSdk
        target.appRelease(android)
        target.appDistribution(android)
        target.java17(android.compileOptions)
        target.guavaAtLeast()
        target.androidxAtLeast()
        target.testLibrariesAtLeast()
        target.lockClasspaths()
        target.coverage()
    }
}

/**
 * JVM unit tests without isReturnDefaultValues: an Android method throws instead of returning null or 0, with which
 * a test would confirm something wrong. Full stacks in the CI log, since the report is only an artifact.
 */
class AndroidUnittestConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.atAndroid { android ->
            val unitTests = android.testOptions.unitTests
            unitTests.isIncludeAndroidResources = false
            unitTests.all { test ->
                testLog(test)
                // The app's photo tests alone take minutes; two forks on the CI runner.
                test.maxParallelForks = (Runtime.getRuntime().availableProcessors() / 2).coerceAtLeast(1)
                // Robolectric on API 36 sets FileDescriptor's descriptor via SharedSecrets (ApplicationSharedMemory);
                // without it a test pinned to Android 16 fails before its first line.
                test.jvmArgs("--add-opens=java.base/java.io=ALL-UNNAMED", "--add-exports=java.base/jdk.internal.access=ALL-UNNAMED")
                // Robolectric fetches its Android library at test time, past Gradle; from the same
                // Google copy of Central as the build, since Central answers CI runners with 429.
                test.systemProperty("robolectric.dependency.repo.url", "https://maven-central.storage-download.googleapis.com/maven2")
                test.systemProperty("robolectric.dependency.repo.id", "CentralMirror")
                // The accessibility checks of every screen test draw the window to measure contrast; the legacy
                // shadows hand out no bitmap to draw into.
                test.systemProperty("robolectric.graphicsMode", "NATIVE")
            }
            target.group("testImplementation", "unit.tests")
        }
    }
}

/** Pure Kotlin without Android (core-model): the same versions, the same test log, detekt, explicit API mode. */
class JvmLibraryConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.pluginFromCatalog("kotlin.jvm")
        target.pluginManager.apply(DetektConvention::class.java)
        target.explicitApi()
        target.moduleEdgesCheck()
        val java = target.extensions.getByType(JavaPluginExtension::class.java)
        java.sourceCompatibility = JavaVersion.VERSION_17
        java.targetCompatibility = JavaVersion.VERSION_17
        target.tasks.withType(KotlinJvmCompile::class.java).configureEach {
            it.compilerOptions.jvmTarget.set(JvmTarget.JVM_17)
        }
        target.warningsAsErrors()
        target.tasks.withType(Test::class.java).configureEach { testLog(it) }
        target.lockClasspaths()
        target.coverage()
    }
}

/**
 * What a module shows another is public, the rest internal (MODULES.md). Explicit API mode makes each
 * public declaration a visible decision instead of the default; the core modules are shared most, so
 * the library conventions switch it on, not only the areas.
 */
internal fun Project.explicitApi() {
    // As a flag on the main compilations only, not through the extension: that also reaches the test fixtures
    // (test helpers other modules' tests use, no API the app depends on), and a second flag to switch it off
    // there draws a warning from Kotlin 2.5.
    tasks.withType(KotlinJvmCompile::class.java).configureEach { task ->
        if (!task.name.contains("Test")) task.compilerOptions.freeCompilerArgs.add("-Xexplicit-api=strict")
    }
}

/** The full stack in the CI log: the test report exists there only as an artifact. */
internal fun testLog(test: Test) {
    test.testLogging.exceptionFormat = TestExceptionFormat.FULL
    test.testLogging.showCauses = true
    test.testLogging.showStackTraces = true
}

/** Compose compiler, buildFeatures.compose and the Compose group including BOM. */
class AndroidComposeConvention : Plugin<Project> {
    override fun apply(target: Project) {
        ModuleEdges.uiViolation(target.name, listOf("brickinventory.android.compose"))?.let { throw GradleException(it) }
        target.atAndroid { android ->
            target.pluginFromCatalog("kotlin.compose")
            android.buildFeatures.compose = true
            val bom = target.libs.findLibrary("androidx.compose.bom").get()
            target.dependencies.add("implementation", target.dependencies.platform(bom))
            target.group("implementation", "compose")
            composeCompiler(target)
        }
    }

    /**
     * One stability file for every module: the models of core-model are compiled without the Compose compiler,
     * so it would count them unstable and recompose every row whose list did not change. With
     * `-PcomposeCompilerReports=true` each module writes its reports and metrics to build/compose-compiler, and the
     * feature modules check them (composeStabilityCheck).
     */
    private fun composeCompiler(target: Project) {
        val compose = target.extensions.getByType(ComposeCompilerGradlePluginExtension::class.java)
        val stable = target.rootProject.layout.projectDirectory.file("config/compose-stability.conf")
        compose.stabilityConfigurationFiles.add(stable)
        // The plugin does not count the file's content as an input: after a change only there the old classes and reports stayed.
        target.tasks.withType(KotlinJvmCompile::class.java).configureEach {
            it.inputs.file(stable).withPropertyName("composeStability").withPathSensitivity(PathSensitivity.NONE)
        }
        if (target.providers.gradleProperty("composeCompilerReports").orNull.toBoolean()) {
            val out = target.layout.buildDirectory.dir("compose-compiler")
            compose.reportsDestination.set(out)
            compose.metricsDestination.set(out)
            // The plugin does not declare the report folder as an output, so a compilation that is up to date
            // from a run without reports would leave it missing; as a declared output it forces a rerun instead.
            target.tasks.withType(KotlinJvmCompile::class.java).matching { it.name == "compileReleaseKotlin" }
                .configureEach { it.outputs.dir(out) }
            target.composeStabilityCheck(out)
        }
    }
}

/** Hilt via KSP (no kapt). */
class AndroidHiltConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.atAndroid {
            target.pluginFromCatalog("ksp")
            target.pluginFromCatalog("hilt")
            target.library("implementation", "hilt.android")
            target.library("ksp", "hilt.compiler")
            kspSequential(target)
            kotlinMetadataForHilt(target)
        }
    }

    /**
     * Hilt reads our classes' Kotlin metadata with kotlin-metadata-jvm, which reads at most one Kotlin version past
     * its own. Dagger 2.61 brings 2.3.21 and refuses the metadata of Kotlin 2.5; the catalog's Kotlin raises it on
     * the processor classpaths only, so a Kotlin step no longer waits for a Dagger release.
     */
    private fun kotlinMetadataForHilt(target: Project) {
        val kotlin = target.libs.findVersion("kotlin").get().requiredVersion
        target.configurations.configureEach { c ->
            if (c.name.startsWith("ksp") || c.name.startsWith("hilt")) {
                c.resolutionStrategy.eachDependency { d ->
                    if (d.requested.group == "org.jetbrains.kotlin" && d.requested.name == "kotlin-metadata-jvm") d.useVersion(kotlin)
                }
            }
        }
    }

    /**
     * Parallel KSP2 tasks share a classloader and sporadically fail or emit no Hilt code (R8 then drops an area).
     * A one-slot shared service runs only KSP sequentially; compiling and tests stay parallel.
     */
    private fun kspSequential(target: Project) {
        val service = target.gradle.sharedServices.registerIfAbsent("kspSequential", KspSequential::class.java) {
            it.maxParallelUsages.set(1)
        }
        target.tasks.matching { it.name.startsWith("ksp") }.configureEach { it.usesService(service) }
    }
}

/** Placeholder for the service that lets KSP tasks run one at a time. */
abstract class KspSequential : BuildService<BuildServiceParameters.None>

/**
 * An area: library with tests, Compose and Hilt. Namespace and edges are set by the module.
 * Serialization and navigation, because every area holds its destinations as @Serializable routes
 * itself; the UI tests, because every area operates screens under Robolectric.
 */
class AndroidFeatureConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.pluginManager.apply(AndroidLibraryConvention::class.java)
        target.pluginFromCatalog("kotlin.serialization")
        target.pluginManager.apply(AndroidComposeConvention::class.java)
        target.pluginManager.apply(AndroidHiltConvention::class.java)
        target.pluginManager.apply(AndroidUnittestConvention::class.java)
        target.pluginManager.apply(PreviewScreenshotConvention::class.java)
        target.library("implementation", "androidx.core.ktx")
        target.library("implementation", "androidx.navigation.compose")
        target.atAndroid { android ->
            // Robolectric reads texts and fonts from the resources.
            android.testOptions.unitTests.isIncludeAndroidResources = true
            val bom = target.libs.findLibrary("androidx.compose.bom").get()
            target.dependencies.add("testImplementation", target.dependencies.platform(bom))
            for (alias in listOf("robolectric", "androidx.test.ext.junit", "androidx.ui.test.junit4"))
                target.library("testImplementation", alias)
            target.library("debugImplementation", "androidx.ui.test.manifest")
        }
    }
}
