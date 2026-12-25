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
    // Design system and the owner's building blocks (instruction row, section card): a guest sees them alike.
    implementation(project(":core-ui"))
    implementation(project(":core-ui-inventory"))
    implementation(project(":core-state"))
    implementation(project(":core-resources"))

    testImplementation(testFixtures(project(":core-state")))
    // The compose rules with the accessibility checks (AccessibleCompose.kt).
    testImplementation(testFixtures(project(":core-ui")))
}
