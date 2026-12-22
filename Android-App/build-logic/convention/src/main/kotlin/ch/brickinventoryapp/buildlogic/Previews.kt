package ch.brickinventoryapp.buildlogic

import ch.brickinventoryapp.buildlogic.edges.ModuleEdges
import io.github.takahirom.roborazzi.RoborazziExtension
import org.gradle.api.Plugin
import org.gradle.api.Project

/**
 * Every @Preview of an area becomes a Roborazzi screenshot test (ComposablePreviewScanner). Goldens lie in the
 * module's src/test/screenshots like the app's, so verifyRoborazziDebug compares them in the same run.
 */
class PreviewScreenshotConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.pluginFromCatalog("roborazzi")
        val roborazzi = target.extensions.getByType(RoborazziExtension::class.java)
        roborazzi.outputDir.set(target.file("src/test/screenshots"))
        roborazzi.generateComposePreviewRobolectricTests.let { previews ->
            previews.enable.set(true)
            // The area's code packages: its stem and any it took in (feature-collection → collection, catalog, parts).
            previews.packages.set(ModuleEdges.packageStems(target.name).sorted().map { "ch.brickinventoryapp.$it" })
            // Previews stay private to their file; the scanner reaches them anyway.
            previews.includePrivatePreviews.set(true)
            previews.robolectricConfig.set(mapOf("sdk" to "[35]"))
        }
        target.atAndroid {
            for (alias in listOf("roborazzi", "roborazzi.compose", "roborazzi.compose.preview.scanner.support",
                "composable.preview.scanner")) {
                target.library("testImplementation", alias)
            }
            // Android Studio renders the previews only with the tooling on the debug classpath.
            target.library("debugImplementation", "androidx.ui.tooling")
        }
    }
}
