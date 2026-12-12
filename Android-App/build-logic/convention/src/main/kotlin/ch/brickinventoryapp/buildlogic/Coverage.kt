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
    COVERAGE_FLOORS[name]?.let { floor ->
        kover.reports { reports -> reports.variant(COVERAGE_VARIANT) { it.verify { v -> v.rule { r -> r.minBound(floor) } } } }
    }
}

/**
 * Line coverage of each module by its own tests, measured and rounded down: it may rise, never sink.
 * The root's bound over all modules let a module go untested as long as the others made up for it.
 * Left out: core-navigation, core-data-api and core-resources hold interfaces, types and texts, no line
 * their own tests could run. Measured 12.12.2026 with koverXmlReportApp per module.
 */
internal val COVERAGE_FLOORS: Map<String, Int> = mapOf(
    "app" to 78,
    "core-auth" to 50,
    "core-contract" to 30,
    "core-data" to 55,
    "core-model" to 21,
    "core-network" to 74,
    "core-offline" to 79,
    "core-purchases" to 59,
    "core-security" to 40,
    "core-services" to 23,
    "core-session" to 57,
    "core-state" to 47,
    "core-ui-inventory" to 43,
    "core-ui-state" to 89,
    "core-ui" to 36,
    "feature-account" to 73,
    "feature-catalog" to 71,
    "feature-collection" to 73,
    "feature-finances" to 71,
    "feature-login" to 74,
    "feature-management" to 72,
    "feature-parts" to 67,
    "feature-share" to 56,
)

/** The merged variant's name: tasks koverXmlReportApp, koverVerifyApp. */
internal const val COVERAGE_VARIANT = "app"
