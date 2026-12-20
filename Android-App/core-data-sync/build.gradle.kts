// Sending the outbox: Reconcile keeps the order, ServerSender talks to the server, OutboxWorker and
// WorkManagerPlanner run it in the background, StoreStockReconciliation reports it to the screens.
// Above core-data: it sends with the Retrofit interfaces and request builders the repositories use
// for their direct attempt; core-data never knows it.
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
    }
}

dependencies {
    api(project(":core-model"))
    // What it implements (Baseline, StockReconciliation).
    implementation(project(":core-data-api"))
    // The Retrofit interfaces, request builders and send classification it shares with the repositories.
    implementation(project(":core-data"))
    // The requests it sends are wire format.
    implementation(project(":core-contract"))
    implementation(project(":core-offline"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    // Retrofit's own OkHttp is older than the one every other module resolves.
    implementation(libs.okhttp)
    implementation(libs.retrofit)
    implementation(libs.androidx.work)
    // @HiltWorker: the worker gets its dependencies in the constructor.
    implementation(libs.androidx.hilt.work)
    ksp(libs.androidx.hilt.compiler)

    testFixturesImplementation(testFixtures(project(":core-data")))
    // Sets, wishlist, parts and figures as the repositories write them before the outbox sends.
    testFixturesImplementation(testFixtures(project(":core-data-collection")))
    testFixturesImplementation(testFixtures(project(":core-data-parts")))
    testFixturesImplementation(project(":core-data-api"))
    testFixturesImplementation(project(":core-offline"))
    testImplementation(testFixtures(project(":core-data")))
    testImplementation(testFixtures(project(":core-data-collection")))
    testImplementation(testFixtures(project(":core-data-parts")))
    testImplementation(testFixtures(project(":core-offline")))
    testImplementation(testFixtures(project(":core-contract")))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    // The encrypted stock as the app opens it, and server answers in wire format.
    androidTestImplementation(testFixtures(project(":core-offline")))
    androidTestImplementation(testFixtures(project(":core-contract")))
    androidTestImplementation(testFixtures(project(":core-data")))
    androidTestImplementation(testFixtures(project(":core-data-parts")))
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
        "ch.brickinventoryapp.datasync.OutboxWorker_*", "ch.brickinventoryapp.datasync.WorkManager*")
    targetTests.set(listOf("ReconcileSendTest", "ReconcileListsTest", "ServerSenderTest", "StockReconciliationTest",
        "OutboxLockTest", "OutboxLockedRetryTest", "OutboxKeyExpiryTest", "OutboxBatchTest", "BatchItemsTest").map { "ch.brickinventoryapp.datasync.$it" })
    threshold.set(80)
}
