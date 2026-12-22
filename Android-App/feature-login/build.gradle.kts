// Sign in, set up a server and QR sign-in.
plugins {
    alias(libs.plugins.brickinventory.android.feature)
}

android {
    namespace = "ch.brickinventoryapp.feature.login"
}

dependencies {
    implementation(project(":core-model"))
    implementation(project(":core-ui-state"))
    // Interfaces only: the implementation reaches the area through Hilt in the app.
    implementation(project(":core-data-api"))
    implementation(project(":core-ui"))
    implementation(project(":core-auth"))
    implementation(project(":core-ui-shell"))
    implementation(project(":core-state"))
    implementation(project(":core-resources"))
    // The QR engine comes from the app per distribution (core-ui, FrameReaders).
    implementation(libs.bundles.camera)
    // Passkeys via the Credential Manager (ui/CredentialManagerQuery.kt); its Play provider is the app's (play only).
    implementation(libs.androidx.credentials)

    // The tests build the repositories themselves (core-data testFixtures, with those of core-data-remote).
    testImplementation(project(":core-data"))
    // The test factories default to an offline store; Kotlin 2.5 warns when the default's type is off the classpath.
    testImplementation(project(":core-offline"))
    // The real address rules (NetworkAddressRules) instead of a double.
    testImplementation(project(":core-network"))
    // The tests build chains and certificate questions; the area itself sees them only via LoginTrust.
    testImplementation(project(":core-security"))
    testImplementation(testFixtures(project(":core-state")))
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
    // Accessibility checks (ATF) on the new dialogs and cards, as in the app module's FlowTest.
    testImplementation(libs.androidx.ui.test.junit4.accessibility)
}
