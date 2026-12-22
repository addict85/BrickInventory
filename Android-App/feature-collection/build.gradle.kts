// The stock as one area: one's own sets (gallery, set detail, watchlist, purchases, comparison, scanner), the
// set catalog (package catalog) and parts, minifigures, manual entries and parts lists (package parts). Catalog
// and parts open the gallery's destinations at nearly every step and change with it.
plugins {
    alias(libs.plugins.brickinventory.android.feature)
}

android {
    namespace = "ch.brickinventoryapp.feature.collection"
}

dependencies {
    implementation(project(":core-model"))
    implementation(project(":core-ui-state"))
    // Interfaces only: the implementation reaches the area through Hilt in the app.
    implementation(project(":core-data-api"))
    implementation(project(":core-ui"))
    implementation(project(":core-ui-inventory"))
    implementation(project(":core-state"))
    implementation(project(":core-ui-shell"))
    implementation(project(":core-resources"))
    // The recognition engine comes from the app per distribution (core-ui, FrameReaders).
    implementation(libs.bundles.camera)

    // The tests build the repositories themselves (core-data testFixtures, with those of core-data-remote).
    testImplementation(project(":core-data"))
    // The real address rules (NetworkAddressRules) instead of a double.
    testImplementation(project(":core-network"))
    testImplementation(testFixtures(project(":core-state")))
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
    // Accessibility checks (ATF) on the new dialogs and cards, as in the app module's FlowTest.
    testImplementation(libs.androidx.ui.test.junit4.accessibility)
    // The test servers answer in wire format.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    // The tests build the cache and edits themselves.
    testImplementation(project(":core-offline"))
    testImplementation(testFixtures(project(":core-offline")))
}
