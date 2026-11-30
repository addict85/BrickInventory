// What protects secrets: the token vault in the Keystore, store keys and
// encrypted stores, TLS trust towards the app's own server, secret
// clipboard, password and passkey rules. Knows neither repositories nor
// Room: core-offline and core-data build on it, never the other way round (ModuleBoundariesTest).
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.mutation)
    alias(libs.plugins.brickinventory.android.hilt)
}

android {
    namespace = "ch.brickinventoryapp.core.security"
    // The AndroidKeyStore exists only on a device (android.yml, job geraetetests).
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
    implementation(project(":core-network"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)

    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
}

// pitest (build-logic, Mutation.kt): test strength measured 30.11.2026, rounded down; raise it with the score.
mutation {
    targetClasses.add("ch.brickinventoryapp.security.*")
    excludedTests.add("ch.brickinventoryapp.security.KeystoreVaultTest")
    threshold.set(85)
}
