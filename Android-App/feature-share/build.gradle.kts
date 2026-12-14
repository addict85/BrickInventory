// Read-only shares as a guest: open a link, confirm the mailed code, look at the shared parts. Online only.
plugins {
    alias(libs.plugins.brickinventory.android.feature)
}

android {
    namespace = "ch.brickinventoryapp.feature.share"
}

dependencies {
    implementation(project(":core-model"))
    implementation(project(":core-ui-state"))
    // Interfaces only: the implementation reaches the area through Hilt in the app.
    implementation(project(":core-data-api"))
    implementation(project(":core-ui"))
    // The instruction row and section card of the owner's set detail: a guest sees them alike.
    implementation(project(":core-ui-inventory"))
    implementation(project(":core-state"))
    implementation(project(":core-resources"))

    testImplementation(testFixtures(project(":core-state")))
}
