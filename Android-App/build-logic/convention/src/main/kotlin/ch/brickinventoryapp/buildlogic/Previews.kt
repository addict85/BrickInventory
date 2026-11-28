package ch.brickinventoryapp.buildlogic

import io.github.takahirom.roborazzi.RoborazziExtension
import org.gradle.api.Plugin
import org.gradle.api.Project

/**
 * Every @Preview of an area becomes a Roborazzi screenshot test: the plugin generates one
 * Robolectric test that ComposablePreviewScanner fills with the previews of the area's
 * package. The goldens lie next to the module's tests (src/test/screenshots), like the
 * app's, so verifyRoborazziDebug compares them in the same run.
 */
class PreviewScreenshotConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.pluginFromCatalog("roborazzi")
        val roborazzi = target.extensions.getByType(RoborazziExtension::class.java)
        roborazzi.outputDir.set(target.file("src/test/screenshots"))
        roborazzi.generateComposePreviewRobolectricTests.let { previews ->
            previews.enable.set(true)
            // The area's code package: feature-catalog → ch.brickinventoryapp.catalog.
            previews.packages.set(listOf("ch.brickinventoryapp." + target.name.removePrefix("feature-")))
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
