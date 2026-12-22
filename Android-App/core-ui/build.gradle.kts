// Design system (package ui: theme, cards, rows, search field, dialogs, camera) and the domain building blocks
// several areas and the guest view draw (package uiinventory). Both know models, texts and nothing of data or
// state (moduleEdgesCheck), so no area can reach another one through this module.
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
    namespace = "ch.brickinventoryapp.core.ui"
    // The dialog tests read texts from the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
    // What the areas' screen tests share: recorded image requests and the photo studio.
    testFixtures.enable = true
}

dependencies {
    api(project(":core-model"))
    implementation(project(":core-ui-state"))
    implementation(project(":core-resources"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    // ListAndDetail splits at the hinge of a foldable (FoldingFeature).
    implementation(libs.androidx.window)
    // Material's adaptive frame: bar or rail placement (TabFrame) and the list-detail panes (ListAndDetail).
    implementation(libs.androidx.material3.adaptive.navigation.suite)
    implementation(libs.androidx.material3.adaptive.layout)
    implementation(libs.bundles.camera)
    // The scanners' engine without Google Play services (ZxingFrameReaders, distribution foss).
    implementation(libs.zxing.core)
    implementation(libs.androidx.appcompat)
    implementation(libs.coil.network.core)
    // The step-up dialog asks the system's passkey picker itself (StepUpDialog).
    implementation(libs.androidx.credentials)

    // Clipboard and dialog windows are checked under Robolectric.
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    // The chart test builds its points from server responses; only the test knows the contract.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    debugImplementation(libs.androidx.ui.test.manifest)

    testFixturesImplementation(platform(libs.androidx.compose.bom))
    testFixturesImplementation(libs.bundles.compose)
    testFixturesImplementation(libs.androidx.ui.test.junit4)
    // Every screen test runs with the Accessibility Test Framework (AccessibleCompose.kt); api, so the tests see it.
    testFixturesApi(libs.androidx.ui.test.junit4.accessibility)
    testFixturesImplementation(libs.robolectric)
    testFixturesImplementation(libs.androidx.test.ext.junit)
    testFixturesImplementation(libs.roborazzi)
    testFixturesImplementation(libs.roborazzi.compose)
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    testFixturesImplementation(libs.androidx.core.ktx)
    // The photo studio reports a fold to WindowInfoTracker (tabletop posture).
    testFixturesImplementation(libs.androidx.window)
    // The photos run with the real address rules, as in the app.
    testFixturesImplementation(project(":core-network"))
    // The same lower bounds as the module's other classpaths (build-logic, androidxAtLeast).
    for (lib in listOf(libs.androidx.arch.core.common, libs.androidx.arch.core.runtime, libs.androidx.tracing,
        libs.androidx.emoji2, libs.androidx.emoji2.views.helper, libs.androidx.activity.ktx)) {
        constraints.add("testFixturesImplementation", lib)
    }
    constraints.add("testFixturesImplementation", "com.google.guava:guava:${libs.versions.guavaAtLeast.get()}")
}
