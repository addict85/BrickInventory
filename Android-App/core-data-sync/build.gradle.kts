// The data layer's background work. Package datasync sends the outbox: Reconcile keeps the order, ServerSender
// talks to the server, OutboxWorker and WorkManagerPlanner run it, StoreStockReconciliation reports to the screens.
// Package datasync.services holds the other components with their own entry point: the jobs following CSV import and PDF
// export, the price alert and the ContentProvider of the parts list. Above core-data, which never knows it: it
// works with the Retrofit interfaces and request builders the repositories use.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.datasync"
    // testStockReconciliation for the state's tests.
    testFixtures.enable = true

    buildFeatures {
        buildConfig = true
    }
    // The server's key lifetime from the one source both apps share: Reconcile holds edits older than that.
    val idempotency = rootProject.file("../shared/idempotency.json").readText()
    val expiryHours = Regex("\"keyExpiryHours\"\\s*:\\s*(\\d+)").find(idempotency)?.groupValues?.get(1)
        ?: throw GradleException("shared/idempotency.json: keyExpiryHours missing")
    defaultConfig.buildConfigField("int", "IDEMPOTENCY_KEY_EXPIRY_HOURS", expiryHours)

    testOptions.unitTests.isIncludeAndroidResources = true
    // The outbox on the encrypted stock with a real socket (android.yml, job device-tests): Robolectric
    // runs Room on the host's plain SQLite (OutboxOnTheDeviceTest).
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
    api(project(":core-model"))
    // What it implements (OutboxState, StockReconciliation).
    implementation(project(":core-data-api"))
    // The request builders and send classification it shares with the repositories.
    implementation(project(":core-data"))
    // The Retrofit interfaces and safeCall it sends with.
    implementation(project(":core-data-remote"))
    // The requests it sends are wire format.
    implementation(project(":core-contract"))
    implementation(project(":core-offline"))
    // Texts and icon of the notifications: the R classes are not transitive.
    implementation(project(":core-resources"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    // Retrofit's own OkHttp is older than the one every other module resolves.
    implementation(libs.okhttp)
    implementation(libs.retrofit)
    implementation(libs.androidx.work)
    // WorkManager alone would pull in Lifecycle 2.5.1; the checksums only know the order of the other modules.
    implementation(libs.androidx.lifecycle.runtime.ktx)
    // @HiltWorker: the workers get their dependencies in the constructor.
    implementation(libs.androidx.hilt.work)
    ksp(libs.androidx.hilt.compiler)

    testFixturesImplementation(testFixtures(project(":core-data")))
    // Sets, wishlist, parts and figures as the repositories write them before the outbox sends.
    testFixturesImplementation(testFixtures(project(":core-data-collection")))
    testFixturesImplementation(project(":core-data-api"))
    testFixturesImplementation(project(":core-offline"))
    testImplementation(testFixtures(project(":core-data")))
    testImplementation(testFixtures(project(":core-data-collection")))
    testImplementation(testFixtures(project(":core-offline")))
    testImplementation(testFixtures(project(":core-contract")))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    // The workers of package datasync.services under WorkManager's test driver.
    testImplementation(libs.androidx.work.testing)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    // The encrypted stock as the app opens it, and server answers in wire format.
    androidTestImplementation(testFixtures(project(":core-offline")))
    androidTestImplementation(testFixtures(project(":core-contract")))
    androidTestImplementation(testFixtures(project(":core-data")))
    androidTestImplementation(testFixtures(project(":core-data-collection")))
    // The store key of the encrypted stock, as the app opens it.
    androidTestImplementation(project(":core-security"))
}

// OutboxRetryWindowTest reads the server's key lifetime; a change there must rerun the tests (BuildConfig follows by itself).
tasks.withType<Test>().configureEach {
    inputs.file(rootProject.file("../shared/idempotency.json")).withPathSensitivity(PathSensitivity.RELATIVE)
}

// pitest (build-logic, Mutation.kt) on the outbox logic. Most tests need Robolectric or the test server, which
// pitest's minions do not run, so only the outbox's JVM tests are named. The WorkManager worker runs only on a
// device; its decisions stand in Reconcile and outboxResult, which are mutated. The batch's JVM tests belong to the
// list, else its code counts as covered but unchecked. Many mutants time out, which varies with the runner's load.
mutation {
    targetClasses.add("ch.brickinventoryapp.datasync.*")
    excludedClasses.addAll("ch.brickinventoryapp.datasync.OutboxWorker", "ch.brickinventoryapp.datasync.OutboxWorker$*",
        "ch.brickinventoryapp.datasync.OutboxWorker_*", "ch.brickinventoryapp.datasync.WorkManager*",
        // The other background jobs share the stem since the package follows the module; the target stays the outbox.
        "ch.brickinventoryapp.datasync.services.*")
    targetTests.set(listOf("ReconcileSendTest", "ReconcileListsTest", "ServerSenderTest", "StockReconciliationTest",
        "OutboxLockTest", "OutboxLockedRetryTest", "OutboxKeyExpiryTest", "OutboxBatchTest", "BatchItemsTest").map { "ch.brickinventoryapp.datasync.$it" })
    threshold.set(80)
}
