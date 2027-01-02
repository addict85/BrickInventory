// The data layer's base above the transport (core-data-remote: clients, Retrofit interfaces, token, device
// stores): the rules every repository shares, session and sign-out cleanup, caches, files, streams and the image
// client. The area repositories lie above it in core-data-collection; sending the outbox in
// core-data-sync, guest shares in core-data-share. Room and the offline store lie in core-offline, vault and TLS
// trust in core-security. Knows no UI: what the app has to contribute comes in via Hilt.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.data"
    // PDF stream and part-list vault without Hilt, for the tests of every module above.
    testFixtures.enable = true

    // ServerClientsTest checks that it runs the debug variant, whose clients log.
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
    // Clients, Retrofit interfaces, token and device stores the repositories' rules and the session build on.
    implementation(project(":core-data-remote"))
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
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    // Network only as implementation: no module above should see OkHttp or Retrofit,
    // it takes the repositories. Tests get both via its testFixtures.
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)
    implementation(libs.okhttp.sse)
    // Coil, DataStore and WorkManager only here: areas get Coil via Compose,
    // whoever names DataStore or WorkManager themselves (app, core-data-sync) include them themselves.
    implementation(libs.coil.core)
    implementation(libs.coil.network.okhttp)
    implementation(libs.androidx.datastore)
    implementation(libs.androidx.work)
    implementation(libs.androidx.appcompat)

    testFixturesApi(project(":core-data-api"))
    testFixturesImplementation(project(":core-security"))
    // Whoever tests with the data layer's fixtures gets the transport's too (test server, TestStore, TestDevice).
    testFixturesApi(testFixtures(project(":core-data-remote")))
    testFixturesApi(libs.bundles.unit.tests)
    testImplementation(testFixtures(project(":core-offline")))
    testImplementation(libs.okhttp.logging)
    // Robolectric-Tests (InventoryDatabaseTest, stores, network clients).
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}

// NetworkSecurityTest reads the app's network and backup rules; without them here a change there took the old green result
// from the build cache.
tasks.withType<Test>().configureEach {
    inputs.dir(rootProject.file("app/src/main/res/xml")).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(rootProject.file("app/src/debug/res/xml")).withPathSensitivity(PathSensitivity.RELATIVE)
}

// pitest (build-logic, Mutation.kt) on the rules every repository shares and on the session's signals. Only
// RepositoryRulesTest runs: the other tests need Robolectric or a test server, which pitest's minions do not run.
mutation {
    targetClasses.addAll("ch.brickinventoryapp.data.repository.*", "ch.brickinventoryapp.data.session.*")
    targetTests.set(listOf("ch.brickinventoryapp.data.RepositoryRulesTest"))
    threshold.set(80)
}
