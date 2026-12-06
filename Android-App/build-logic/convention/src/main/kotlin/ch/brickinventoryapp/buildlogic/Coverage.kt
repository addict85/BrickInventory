package ch.brickinventoryapp.buildlogic

import kotlinx.kover.gradle.plugin.dsl.KoverProjectExtension
import org.gradle.api.Project

/**
 * Kover over the debug unit tests only (release would run every test twice). Variant `app` gathers Android and pure
 * Kotlin modules under one name, so the root merges them (koverXmlReportApp, koverVerifyApp).
 */
internal fun Project.coverage() {
    pluginFromCatalog("kover")
    val kover = extensions.getByType(KoverProjectExtension::class.java)
    for (android in listOf("com.android.library", "com.android.application")) {
        pluginManager.withPlugin(android) {
            kover.currentProject.createVariant(COVERAGE_VARIANT) { it.add("debug") }
        }
    }
    pluginManager.withPlugin("org.jetbrains.kotlin.jvm") {
        kover.currentProject.createVariant(COVERAGE_VARIANT) { it.add("jvm") }
    }
}

/** The merged variant's name: tasks koverXmlReportApp, koverVerifyApp. */
internal const val COVERAGE_VARIANT = "app"
