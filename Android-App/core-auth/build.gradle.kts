// Proof of presence on this device: app lock, step guard with its Keystore keys and key
// attestation, and the secret clipboard. Without Compose (ModuleEdges.withoutUi): core-ui-shell draws
// the screens for it and the areas call it, so the design system stays free of security logic.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.auth"
}

dependencies {
    api(project(":core-model"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.biometric)
    // FragmentActivity for the prompt, in the version the other modules resolve (biometric alone pulls fragment 1.2.5).
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.kotlinx.coroutines.android)

    // The clipboard is checked under Robolectric.
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}

// pitest (build-logic, Mutation.kt) on the decisions of lock and step guard. The Keystore, the biometric prompt and
// the clipboard only run on a device or under Robolectric, which pitest's minions do not load.
mutation {
    targetClasses.add("ch.brickinventoryapp.auth.*")
    excludedClasses.addAll("ch.brickinventoryapp.auth.KeystoreKey*", "ch.brickinventoryapp.auth.DevicesKey*",
        "ch.brickinventoryapp.auth.AppLockKey*", "ch.brickinventoryapp.auth.BiometricScreenLock*",
        "ch.brickinventoryapp.auth.SecretClipboard*", "ch.brickinventoryapp.auth.Uptime*", "ch.brickinventoryapp.auth.AppUnlockingKt*")
    excludedTests.addAll("ch.brickinventoryapp.auth.SecretClipboardTest", "ch.brickinventoryapp.auth.DeviceLockTest")
    threshold.set(75)
}
