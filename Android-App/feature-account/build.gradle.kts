// Settings: account, household, storage locations, CSV, alerts and one's own shares. The admins' monitoring is
// feature-management; the device switches both show live in core-state.
plugins {
    alias(libs.plugins.brickinventory.android.feature)
}

android {
    namespace = "ch.brickinventoryapp.feature.account"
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
    // A passkey as step-up proof via the Credential Manager (screens/StepUpDialog.kt); the Play provider is the app's.
    implementation(libs.androidx.credentials)
    // The otpauth link as a QR code for an authenticator on a second device (screens/OtpauthQr.kt).
    implementation(libs.zxing.core)

    // The tests build the repositories themselves (core-data testFixtures, with those of core-data-remote).
    testImplementation(project(":core-data"))
    // The test factories default to an offline store; Kotlin 2.5 warns when the default's type is off the classpath.
    testImplementation(project(":core-offline"))
    // The owner's list of shares (testOwnSharesRepository).
    testImplementation(testFixtures(project(":core-data-share")))
    testImplementation(testFixtures(project(":core-state")))
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
    // CsvImportViewModelTest answers with the server's CSV status in wire format.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
}
