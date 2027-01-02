import java.time.LocalDate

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
    // Certificates of a public CA in miniature, for the trust tests here and of the client above.
    testFixtures.enable = true
    // The AndroidKeyStore exists only on a device (android.yml, job device-tests).
    defaultConfig.testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    testOptions.managedDevices.allDevices.create("pixel6Api34", com.android.build.api.dsl.ManagedVirtualDevice::class.java) {
        device = "Pixel 6"
        apiLevel = 34
        systemImageSource = "aosp-atd"
        testedAbi = "x86_64"
    }
    // minSdk and the newest level beside it (android.yml, job device-matrix): Keystore, SQLCipher and
    // storage rules changed between them, and a test green on 34 says nothing about either end.
    testOptions.managedDevices.allDevices.create("pixel6Api30", com.android.build.api.dsl.ManagedVirtualDevice::class.java) {
        device = "Pixel 6"
        apiLevel = 30
        systemImageSource = "aosp-atd"
        // Below 31 AGP would pick x86, whose ATD image is under a preview licence the runners have not accepted.
        // The image follows require64Bit; testedAbi only names the ABI the tests are built for.
        require64Bit = true
        testedAbi = "x86_64"
    }
    testOptions.managedDevices.allDevices.create("pixel6Api36", com.android.build.api.dsl.ManagedVirtualDevice::class.java) {
        device = "Pixel 6"
        apiLevel = 36
        systemImageSource = "aosp"
        testedAbi = "x86_64"
    }
}

dependencies {
    implementation(project(":core-model"))
    // Logging (AppLog): vault warnings only in the debug build.
    implementation(project(":core-resources"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)

    // CertificatePinTest pins through the renewable TLS factory the network guard uses.
    testImplementation(project(":core-network"))
    testImplementation(testFixtures(project(":core-security")))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
}

// ServerProofTest reads the cases shared with the server; a change there must rerun it, not take the cached result.
tasks.withType<Test>().configureEach {
    inputs.file(rootProject.file("../shared/server-proof.json")).withPathSensitivity(PathSensitivity.RELATIVE)
}

// pitest (build-logic, Mutation.kt): test strength measured 30.11.2026, rounded down; raise it with the score.
mutation {
    targetClasses.add("ch.brickinventoryapp.security.*")
    excludedTests.add("ch.brickinventoryapp.security.KeystoreVaultTest")
    // Only the device has an AndroidKeyStore (GuestKeysOnTheDeviceTest); NONE is exercised by core-data's share tests.
    excludedClasses.addAll("ch.brickinventoryapp.security.KeystoreGuestKeys*", "ch.brickinventoryapp.security.GuestKeys*")
    threshold.set(85)
    // The trust decision is a pure table (TrustDecisionTableTest): every mutant there must die.
    fullyKilled.add("TrustDecision.kt")
}

// CA_FAMILIES (PinTrust.kt) is a reviewed list with a date: 60 days ahead every build warns, once it is due a
// release build stops. The app itself falls back to asking (currentCaFamilies), so a debug build may go on.
fun caFamiliesCheck(name: String, aheadDays: Long, stop: Boolean) = tasks.register(name) {
    val source = layout.projectDirectory.file("src/main/java/ch/brickinventoryapp/security/PinTrust.kt")
    inputs.file(source)
    doLast {
        val found = Regex("CA_FAMILIES_REVIEWED_UNTIL: String = \"(\\d{4}-\\d{2}-\\d{2})\"").find(source.asFile.readText())
            ?: throw GradleException("CA_FAMILIES_REVIEWED_UNTIL not found in PinTrust.kt")
        val due = LocalDate.parse(found.groupValues[1])
        if (LocalDate.now().plusDays(aheadDays) <= due) return@doLast
        val text = "CA_FAMILIES review due $due: check the roots against the Mozilla store and move the date (PinTrust.kt)."
        if (stop) throw GradleException(text) else logger.warn("w: $text")
    }
}
val caFamiliesReview = caFamiliesCheck("caFamiliesReview", aheadDays = 60, stop = false)
val caFamiliesReleaseGate = caFamiliesCheck("caFamiliesReleaseGate", aheadDays = 0, stop = true)
tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(caFamiliesReview) }
tasks.matching { it.name == "preReleaseBuild" }.configureEach { dependsOn(caFamiliesReleaseGate) }
