// What protects secrets: the token vault in the Keystore, store keys and
// encrypted stores, TLS trust towards the app's own server,
// password and passkey rules. Knows neither repositories nor
// Room: core-offline and core-data build on it, never the other way round (moduleEdgesCheck).
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.mutation)
    alias(libs.plugins.brickinventory.android.hilt)
}

android {
    namespace = "ch.brickinventoryapp.core.security"
    // The AndroidKeyStore exists only on a device (android.yml, job device-tests).
    defaultConfig.testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    testOptions.managedDevices.allDevices.create("pixel6Api34", com.android.build.api.dsl.ManagedVirtualDevice::class.java) {
        device = "Pixel 6"
        apiLevel = 34
        systemImageSource = "aosp-atd"
    }
}

dependencies {
    implementation(project(":core-model"))
    // Logging: vault warnings only in the debug build.
    implementation(project(":core-log"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)

    // CertificatePinTest pins through the renewable TLS factory the network guard uses.
    testImplementation(project(":core-network"))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
}

// pitest (build-logic, Mutation.kt): test strength measured 30.11.2026, rounded down; raise it with the score.
mutation {
    targetClasses.add("ch.brickinventoryapp.security.*")
    excludedTests.add("ch.brickinventoryapp.security.KeystoreVaultTest")
    // Only the device has an AndroidKeyStore (GuestKeysOnTheDeviceTest); NONE is exercised by core-data's share tests.
    excludedClasses.addAll("ch.brickinventoryapp.security.KeystoreGuestKeys*", "ch.brickinventoryapp.security.GuestKeys*")
    threshold.set(85)
}
