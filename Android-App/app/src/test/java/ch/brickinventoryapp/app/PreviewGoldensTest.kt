package ch.brickinventoryapp.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import sergio.sastre.composable.preview.scanner.android.AndroidComposablePreviewScanner
import java.io.File

/**
 * The areas' @Previews and their goldens stay in step. verifyRoborazziDebug compares only
 * what a preview still draws: a renamed or removed preview would leave its image behind
 * unnoticed, and an area without previews would photograph nothing and stay green.
 *
 * Counter-checks (measured red as patches):
 *   preview-without-golden   a new preview in LoginPreviews.kt without a recorded image
 *                            → red “every preview has its golden”
 *   golden-without-preview   SetupLegacyPreview removed, its image stays → red “no golden outlives …”
 *   photos-count-as-previews the package filter on the goldens removed → red, the same test
 */
class PreviewGoldensTest {

    private val previews = AndroidComposablePreviewScanner().scanPackageTrees("ch.brickinventoryapp")
        .includePrivatePreviews().getPreviews()

    /** Android-App/; Gradle starts the tests in the module folder. */
    private val project = checkNotNull(File("").absoluteFile.parentFile)

    private val areas = project.listFiles { f -> f.isDirectory && f.name.startsWith("feature-") }.orEmpty().sortedBy { it.name }

    /** Roborazzi names an image `<declaring class>.<function>.<preview name>_<qualifiers>.png`. */
    private val previewIds = previews.map { "${it.declaringClass}.${it.methodName}." }.toSet()

    // The areas' screen photos (`gallery_classic_light_phone.png`) lie next to them; they belong to a
    // photo test, not to a preview, and carry no package in their name.
    private val goldens = areas.flatMap { area ->
        File(area, "src/test/screenshots").listFiles { f -> f.extension == "png" && f.name.startsWith("ch.brickinventoryapp.") }
            .orEmpty().map { area.name to it.name }
    }

    @Test
    fun `every area has previews`() {
        assertTrue("Only ${areas.size} areas found under ${project.path}", areas.size >= 7)
        val without = areas.map { it.name }.filter { area ->
            previews.none { it.declaringClass.startsWith("ch.brickinventoryapp.${area.removePrefix("feature-")}.") }
        }
        assertEquals("areas without a @Preview", emptyList<String>(), without)
    }

    @Test
    fun `every preview has its golden`() {
        val missing = previewIds.filter { id -> goldens.none { it.second.startsWith(id) } }.sorted()
        assertEquals("previews without a recorded image (recordRoborazziDebug)", emptyList<String>(), missing)
    }

    @Test
    fun `no golden outlives its preview`() {
        val stale = goldens.filter { (_, name) -> previewIds.none { name.startsWith(it) } }.map { "${it.first}/${it.second}" }
        assertEquals("images without their preview", emptyList<String>(), stale)
    }
}
