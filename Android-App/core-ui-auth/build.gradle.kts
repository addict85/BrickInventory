// The screens of core-auth: app lock, step lock, the warning without a screen lock and the copy warning.
// Apart from the design system, so core-ui holds building blocks without domain knowledge and a change to
// core-auth does not rebuild every area.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.compose)
}

android {
    namespace = "ch.brickinventoryapp.core.uiauth"
    // The test activity comes from the merged test manifest (ui-test-manifest).
    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    api(project(":core-model"))
    implementation(project(":core-resources"))
    implementation(project(":core-ui"))
    implementation(project(":core-auth"))
    implementation(libs.androidx.core.ktx)

    // The overview protection is checked against a real window under Robolectric.
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.ui.test.junit4)
    debugImplementation(libs.androidx.ui.test.manifest)
}
