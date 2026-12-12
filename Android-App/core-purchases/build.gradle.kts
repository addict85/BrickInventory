// The purchases of an entry (set, manual part, manual figure) and their ViewModel: two areas show them
// (feature-collection, feature-parts) without knowing each other. Above core-state, without UI.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.hilt)
}

android {
    namespace = "ch.brickinventoryapp.core.purchases"
}

dependencies {
    api(project(":core-model"))
    implementation(project(":core-ui-state"))
    implementation(project(":core-data-api"))
    implementation(project(":core-session"))
    implementation(project(":core-resources"))
    implementation(project(":core-state"))
    api(libs.androidx.lifecycle.viewmodel)

    // The tests assemble real repositories against a test server, as in core-state.
    testImplementation(testFixtures(project(":core-state")))
    testImplementation(project(":core-data"))
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    testImplementation(project(":core-offline"))
    testImplementation(testFixtures(project(":core-offline")))
}
