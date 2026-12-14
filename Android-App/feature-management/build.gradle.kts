// Monitoring for admins: cache, quotas, log, jobs.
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
    // The step guard the admin page waits for (StepLock); the activity holds it.
    implementation(project(":core-auth"))
    implementation(project(":core-ui-auth"))
    implementation(project(":core-ui-inventory"))
    implementation(project(":core-state"))
    implementation(project(":core-navigation"))
    implementation(project(":core-session"))
    implementation(project(":core-resources"))

    // The tests build the repositories themselves (core-data testFixtures).
    testImplementation(project(":core-data"))
    testImplementation(testFixtures(project(":core-state")))
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
}
