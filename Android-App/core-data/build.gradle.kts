// Network (Retrofit, OkHttp), DataStore, repositories, sending the outbox and
// the Hilt modules for it. Room and the offline store lie in core-offline, vault and
// TLS trust in core-security. Knows no UI: what the app has to contribute
// (start destination, AppVersion) comes in via Hilt.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.data"
    // Test API, test server and repositories without Hilt, for the tests of every module above.
    testFixtures.enable = true

    buildFeatures {
        buildConfig = true
    }
    // The server's key lifetime from the one source both apps share: Reconcile holds edits older than that.
    val idempotency = rootProject.file("../shared/idempotency.json").readText()
    val expiryHours = Regex("\"keyExpiryHours\"\\s*:\\s*(\\d+)").find(idempotency)?.groupValues?.get(1)
        ?: throw GradleException("shared/idempotency.json: keyExpiryHours missing")
    defaultConfig.buildConfigField("int", "IDEMPOTENCY_KEY_EXPIRY_HOURS", expiryHours)

    // The Robolectric tests read the resources.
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
    // What it implements; the areas know only this.
    implementation(project(":core-data-api"))
    // Only internally: the repositories map the wire format to domain and view types.
    implementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    // Guards and network policy. Whoever names something from it themselves (NetworkPolicy)
    // includes core-network themselves; nothing of it reaches beyond core-data.
    implementation(project(":core-network"))
    // Vault, store key and TLS trust; the areas that show something of it name it themselves.
    implementation(project(":core-security"))
    // Room and offline store only internally: the repositories deliver Local from core-model,
    // the UI sees the outbox only through what the repositories report.
    implementation(project(":core-offline"))
    implementation(project(":core-resources"))
    implementation(project(":core-log"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    // Network only as implementation: no module above should see OkHttp or Retrofit,
    // it takes the repositories. Tests get both via its testFixtures.
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)
    implementation(libs.okhttp.logging)
    implementation(libs.okhttp.sse)
    // Coil, DataStore and WorkManager only here: areas get Coil via Compose,
    // whoever names DataStore or WorkManager themselves (app, core-services) include them themselves.
    implementation(libs.coil.core)
    implementation(libs.coil.network.okhttp)
    implementation(libs.androidx.datastore)
    implementation(libs.androidx.work)
    // @HiltWorker: the workers get their dependencies in the constructor.
    implementation(libs.androidx.hilt.work)
    ksp(libs.androidx.hilt.compiler)
    implementation(libs.androidx.appcompat)

    testFixturesApi(project(":core-data-api"))
    // TestAppLanguage stands in for LocalizedLanguage wherever a test builds a worker or the widget.
    testFixturesApi(project(":core-resources"))
    testFixturesImplementation(project(":core-offline"))
    testFixturesImplementation(testFixtures(project(":core-offline")))
    testFixturesImplementation(testFixtures(project(":core-contract")))
    testFixturesImplementation(project(":core-security"))
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    // testShares() builds ShareRepositoryImpl, whose account comes in as a Provider.
    testFixturesImplementation(libs.javax.inject)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    // The encrypted stock as the app opens it, and server answers in wire format.
    androidTestImplementation(testFixtures(project(":core-offline")))
    androidTestImplementation(testFixtures(project(":core-contract")))
    testFixturesApi(libs.bundles.unit.tests)
    testFixturesApi(libs.retrofit)
    testFixturesApi(libs.retrofit.kotlinx.serialization)
    testImplementation(testFixtures(project(":core-offline")))
    // Robolectric-Tests (InventoryDatabaseTest, stores, network clients).
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}

// OutboxRetryWindowTest reads the server's key lifetime; a change there must rerun the tests (BuildConfig follows by itself).
tasks.withType<Test>().configureEach {
    inputs.file(rootProject.file("../shared/idempotency.json")).withPathSensitivity(PathSensitivity.RELATIVE)
}

// pitest (build-logic, Mutation.kt) on the outbox logic (`data.local`). Most tests of the module need Robolectric
// or the test server, which pitest's minions do not run, so only the outbox's JVM tests are named. The WorkManager
// workers run only on a device; their decisions stand in Reconcile and outboxResult, which are mutated.
mutation {
    targetClasses.add("ch.brickinventoryapp.data.local.*")
    excludedClasses.addAll("ch.brickinventoryapp.data.local.OutboxWorker", "ch.brickinventoryapp.data.local.OutboxWorker$*",
        "ch.brickinventoryapp.data.local.OutboxWorker_*", "ch.brickinventoryapp.data.local.RedemptionWorker*",
        "ch.brickinventoryapp.data.local.WorkManager*")
    targetTests.set(listOf("ReconcileSendTest", "ReconcileListsTest", "ServerSenderTest", "StockReconciliationTest",
        "OutboxLockTest", "OutboxLockedRetryTest", "OutboxKeyExpiryTest").map { "ch.brickinventoryapp.data.$it" })
    threshold.set(83)
}
