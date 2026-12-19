// The data layer's base: network clients (Retrofit, OkHttp), all Retrofit interfaces, token, session, caches,
// device stores and the rules every repository shares. The area repositories lie above it in core-data-account,
// -collection, -parts and -finances; sending the outbox in core-data-sync, guest shares in core-data-share.
// Room and the offline store lie in core-offline, vault and TLS trust in core-security. Knows no UI: what the
// app has to contribute (start destination, AppVersion) comes in via Hilt.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.data"
    // Test API, test server and stores without Hilt, for the tests of every module above.
    testFixtures.enable = true

    buildFeatures {
        buildConfig = true
    }

    // The Robolectric tests read the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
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
    testFixturesApi(libs.bundles.unit.tests)
    testFixturesApi(libs.retrofit)
    testFixturesApi(libs.retrofit.kotlinx.serialization)
    testImplementation(testFixtures(project(":core-offline")))
    // Robolectric-Tests (InventoryDatabaseTest, stores, network clients).
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}

// pitest (build-logic, Mutation.kt) on the rules every repository shares and on the session's signals. Only
// RepositoryRulesTest runs: the other tests need Robolectric or a test server, which pitest's minions do not run.
// The threshold is a first, conservative value, not yet measured; raise it to the measured score rounded down.
mutation {
    targetClasses.addAll("ch.brickinventoryapp.data.repository.*", "ch.brickinventoryapp.data.session.*")
    targetTests.set(listOf("ch.brickinventoryapp.data.RepositoryRulesTest"))
    threshold.set(60)
}
