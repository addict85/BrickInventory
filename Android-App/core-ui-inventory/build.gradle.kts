// The domain building blocks several areas and the guest view draw: filter sheet, household and storage choice,
// manual entries, price chart, value tiles and the owner views' tiles, rows and sections, and the list of
// waiting changes. Drawn with the design system of core-ui; like it, it knows models and texts and nothing of
// data or state (moduleEdgesCheck), so no area reaches another one through it.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.compose)
    // Photos of the shared building blocks: owner and guest views draw the same ones, one golden covers both.
    alias(libs.plugins.roborazzi)
}

roborazzi {
    outputDir.set(file("src/test/screenshots"))
}

android {
    namespace = "ch.brickinventoryapp.core.uiinventory"
    // The tests read texts from the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    api(project(":core-model"))
    implementation(project(":core-ui-state"))
    implementation(project(":core-resources"))
    implementation(project(":core-ui"))
    implementation(libs.androidx.core.ktx)

    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
    // The chart test builds its points from server responses; only the test knows the contract.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    debugImplementation(libs.androidx.ui.test.manifest)
}
