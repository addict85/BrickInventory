// What every area gets from the app's frame, drawn in Compose above the session: the area environment
// (AreaEnvironment: NavController, images, snackbar, session flows) and the screens of core-auth (app lock,
// step lock, the warning without a screen lock, the copy warning). Both need Compose and the state below, which
// core-ui must not know and core-state, without Compose, cannot draw.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.compose)
}

android {
    namespace = "ch.brickinventoryapp.core.uishell"
    // The test activity comes from the merged test manifest (ui-test-manifest).
    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    api(project(":core-model"))
    implementation(project(":core-resources"))
    implementation(project(":core-ui"))
    implementation(project(":core-ui-state"))
    implementation(project(":core-auth"))
    implementation(project(":core-state"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)

    // The overview protection is checked against a real window under Robolectric.
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.ui.test.junit4)
    // The compose rules with the accessibility checks (AccessibleCompose.kt).
    testImplementation(testFixtures(project(":core-ui")))
    debugImplementation(libs.androidx.ui.test.manifest)
}
