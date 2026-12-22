// The admins' monitoring: cache, quotas, log and background jobs of the server. It shares the device switches
// with the settings through core-state (DevicesSettingsViewModel) and the step lock through core-ui-shell.
plugins {
    alias(libs.plugins.brickinventory.android.feature)
}

android {
    namespace = "ch.brickinventoryapp.feature.management"
}

dependencies {
    implementation(project(":core-model"))
    implementation(project(":core-ui-state"))
    // Interfaces only: the implementation reaches the area through Hilt in the app.
    implementation(project(":core-data-api"))
    implementation(project(":core-ui"))
    implementation(project(":core-ui-inventory"))
    implementation(project(":core-auth"))
    implementation(project(":core-ui-shell"))
    implementation(project(":core-state"))
    implementation(project(":core-resources"))

    // The tests build the repositories themselves (core-data testFixtures, with those of core-data-remote).
    testImplementation(project(":core-data"))
    // The test factories default to an offline store; Kotlin 2.5 warns when the default's type is off the classpath.
    testImplementation(project(":core-offline"))
    testImplementation(testFixtures(project(":core-state")))
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
}
