package ch.brickinventoryapp.buildlogic

import kotlinx.kover.gradle.plugin.dsl.KoverProjectExtension
import org.gradle.api.Project

/**
 * Kover measures what the unit tests run. Only the debug variant: the release unit tests
 * would run every test a second time for the same code. The variant `app` gathers
 * Android (debug) and pure Kotlin (jvm) modules under one name, so the root project
 * can merge them into one report (koverXmlReportApp, koverVerifyApp).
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
