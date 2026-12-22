package ch.brickinventoryapp.buildlogic

import com.android.build.api.dsl.ApplicationExtension
import org.gradle.api.GradleException
import org.gradle.api.Project

/**
 * Which app is built: `play` for Google Play (ML Kit and Play's passkey provider from Google Play services) or
 * `foss` without any Google service, for F-Droid and the APK on GitHub (`-Pdistribution=foss`). A property,
 * not a product flavor: a flavor renames every variant task (testDebugUnitTest, lintRelease, the Baseline
 * Profile and benchmark targets) that CI, the docs and the release scripts name.
 */
internal enum class Distribution(val id: String) { PLAY("play"), FOSS("foss") }

internal val Project.distribution: Distribution
    get() {
        val id = providers.gradleProperty("distribution").getOrElse(Distribution.PLAY.id)
        return Distribution.entries.firstOrNull { it.id == id }
            ?: throw GradleException("distribution=$id: only ${Distribution.entries.joinToString(" or ") { it.id }}")
    }

/**
 * BuildConfig.DISTRIBUTION, the distribution's own sources and assets (src/play, src/foss), its own lock file
 * and the license report. The dependencies themselves stand in app/build.gradle.kts, next to the others.
 */
internal fun Project.appDistribution(android: ApplicationExtension) {
    val d = distribution
    android.defaultConfig.buildConfigField("String", "DISTRIBUTION", "\"${d.id}\"")
    android.sourceSets.getByName("main").apply {
        kotlin.directories.add("src/${d.id}/java")
        assets.directories.add("src/${d.id}/assets")
    }
    // foss resolves other classpaths than play; a lock file each keeps both strict.
    if (d == Distribution.FOSS) dependencyLocking.lockFile.set(file("gradle-foss.lockfile"))
    licenseTasks(d)
}
