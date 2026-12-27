// The local truth of the UI: lists and outbox per account in Room
// (SQLCipher), offline store and the local application of edits. Knows
// neither network nor repositories: sending (sync, OutboxWorker) lives in
// core-data, which builds on this (moduleEdgesCheck).
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

ksp {
    // Room stores the schema per version here; checked in so that a migration
    // can be checked against the earlier version (StockMigrationTest).
    arg("room.schemaLocation", "$projectDir/schemas")
}

android {
    namespace = "ch.brickinventoryapp.core.offline"
    // The Room tests run under Robolectric and read the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
    // Room in memory for the tests of core-data, which may not see the database itself.
    testFixtures.enable = true
    // SQLCipher and the migrations on a real Android (android.yml, job device-tests): Robolectric
    // runs Room on the host's plain SQLite, never on the encrypted file the app writes.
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

// MigrationTestHelper reads the checked-in schemas from the test APK's assets.
androidComponents.onVariants { variant ->
    variant.androidTest?.sources?.assets?.addStaticSourceDirectory("$projectDir/schemas")
}

dependencies {
    api(project(":core-model"))
    // The database key comes from the store key.
    implementation(project(":core-security"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    implementation(libs.sqlcipher.android)
    ksp(libs.androidx.room.compiler)

    testFixturesImplementation(libs.androidx.room.runtime)
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    // EncryptedRoom opens the stock under the store key, as the app does.
    testFixturesImplementation(project(":core-security"))
    // The tests build server responses as core-data maps them; the store itself does not know them.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    // Room-Tests laufen unter Robolectric (StockMigrationTest).
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.room.testing)
}

// pitest (build-logic, Mutation.kt): test strength measured 15.12.2026, rounded down. The Robolectric tests
// (Room, SQLCipher) load their own class loader and stay out.
mutation {
    targetClasses.add("ch.brickinventoryapp.offline.*")
    excludedTests.add("ch.brickinventoryapp.offline.room.DatabaseLockCloseTest")
    excludedTests.add("ch.brickinventoryapp.offline.room.StockFlowAcrossLockTest")
    excludedTests.add("ch.brickinventoryapp.offline.room.StockUnlockWithoutBroadcastTest")
    excludedTests.add("ch.brickinventoryapp.offline.StockMigrationTest")
    excludedTests.add("ch.brickinventoryapp.offline.InventoryDatabaseTest")
    excludedTests.add("ch.brickinventoryapp.offline.OutboxStepsTest")
    excludedTests.add("ch.brickinventoryapp.offline.StoreObservationTest")
    excludedTests.add("ch.brickinventoryapp.offline.room.TargetedObservationTest")
    excludedTests.add("ch.brickinventoryapp.offline.room.PartialWriteTest")
    threshold.set(86)
}
