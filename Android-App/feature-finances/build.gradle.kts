// Finances, vouchers and the PDF viewer.
plugins {
    alias(libs.plugins.brickinventory.android.feature)
}

android {
    namespace = "ch.brickinventoryapp.feature.finances"
}

dependencies {
    implementation(project(":core-model"))
    implementation(project(":core-ui-state"))
    // Interfaces only: the implementation reaches the area through Hilt in the app.
    implementation(project(":core-data-api"))
    implementation(project(":core-ui"))
    implementation(project(":core-auth"))
    implementation(project(":core-ui-auth"))
    implementation(project(":core-ui-inventory"))
    implementation(project(":core-state"))
    implementation(project(":core-navigation"))
    implementation(project(":core-resources"))

    // The tests build the repositories themselves (core-data testFixtures).
    testImplementation(project(":core-data"))
    // The test factories default to an offline store; Kotlin 2.5 warns when the default's type is off the classpath.
    testImplementation(project(":core-offline"))
    // The real address rules (NetworkAddressRules) instead of a double.
    testImplementation(project(":core-network"))
    testImplementation(testFixtures(project(":core-state")))
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
    // The test servers answer in the wire format.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    // The test factories name the store cipher in their signatures.
    testImplementation(project(":core-security"))
}
