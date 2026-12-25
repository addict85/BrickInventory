// The transport of the data layer: OkHttp clients and Retrofit (with the generated interfaces in dataremote.api),
// token, swap and sign-out jobs, binding of the request key, and the device stores the token and the trust read.
// Below core-data, which keeps the repositories' rules, the session, caches, files and streams. Knows no UI and no
// repository: what it sends comes back as Outcome through safeCall.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.data.remote"
    // Test server, test API and device stores without Hilt, for the tests of every module above.
    testFixtures.enable = true

    // BuildConfig.DEBUG switches the network log on (ServerClient).
    buildFeatures {
        buildConfig = true
    }

    // The Robolectric tests read the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    api(project(":core-model"))
    // The interfaces the device stores, token and binding implement.
    implementation(project(":core-data-api"))
    // The Retrofit interfaces speak the wire format.
    implementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    // Guards, network policy and the error body every response is read with.
    implementation(project(":core-network"))
    // Vault, token encryption and TLS trust.
    implementation(project(":core-security"))
    // The gallery row lands in the offline store (SharedMappings).
    implementation(project(":core-offline"))
    implementation(project(":core-resources"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    // Network only as implementation: modules above see Retrofit types only where they name them themselves.
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)
    implementation(libs.okhttp.logging)
    implementation(libs.androidx.datastore)
    implementation(libs.androidx.work)
    // @HiltWorker: the sign-out and binding workers get their dependencies in the constructor.
    implementation(libs.androidx.hilt.work)
    ksp(libs.androidx.hilt.compiler)

    testFixturesApi(project(":core-data-api"))
    // TestAppLanguage stands in for LocalizedLanguage wherever a test builds a worker or the widget.
    testFixturesApi(project(":core-resources"))
    testFixturesImplementation(project(":core-offline"))
    testFixturesImplementation(testFixtures(project(":core-offline")))
    testFixturesImplementation(testFixtures(project(":core-contract")))
    testFixturesImplementation(project(":core-security"))
    testFixturesImplementation(project(":core-model"))
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    // TestDevice builds the device stores on a DataStore the test opens.
    testFixturesImplementation(libs.androidx.datastore)
    testFixturesImplementation(libs.javax.inject)
    testFixturesApi(libs.bundles.unit.tests)
    testFixturesApi(libs.retrofit)
    testFixturesApi(libs.retrofit.kotlinx.serialization)
    testImplementation(testFixtures(project(":core-offline")))
    testImplementation(testFixtures(project(":core-security")))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.okhttp.logging)
}

// pitest (build-logic, Mutation.kt) on safeCall, which reads every response of the own server: it was mutated in
// core-data's data.repository before the transport moved here. Only SafeCallTest runs, the module's other tests need
// Robolectric or a test server. The threshold is the measured test strength, rounded down.
mutation {
    targetClasses.addAll("ch.brickinventoryapp.dataremote.client.SafeCallKt", "ch.brickinventoryapp.dataremote.client.SafeCallKt$*")
    targetTests.set(listOf("ch.brickinventoryapp.dataremote.SafeCallTest"))
    threshold.set(88)
}
