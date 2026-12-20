// The collection area's repositories: sets, trash, wishlist, price alerts, set files, the catalogue, set creation
// over the server's event stream, and the finances (values, price history, vouchers). Catalogue and finances live
// here rather than in modules of their own: each is two small repositories over the sets' stock, and a module
// per few hundred lines costs more build and lockfile upkeep than it separates.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    // The vouchers' refusal body (BalanceRefusal) is read with kotlinx.serialization.
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
}

android {
    namespace = "ch.brickinventoryapp.core.datacollection"
    testFixtures.enable = true
    // The Robolectric tests read the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    api(project(":core-model"))
    // What it implements; the areas know only this.
    implementation(project(":core-data-api"))
    // Retrofit interfaces, fetch and conflict rules, network state: the base every area module shares.
    implementation(project(":core-data"))
    // Only internally: the repositories map the wire format to domain and view types.
    implementation(project(":core-contract"))
    // The offline store the repositories read from and write through.
    implementation(project(":core-offline"))
    // The placeholder address the guard rewrites to the configured server (SetCreateSseClient), and the
    // server's error body of a voucher refusal (ErrorBody).
    implementation(project(":core-network"))
    implementation(libs.kotlinx.coroutines.android)
    // Retrofit's own OkHttp is older than the one every other module resolves.
    implementation(libs.okhttp)
    implementation(libs.retrofit)

    // Factories without Hilt (test<Name>Repository) for the tests of every module above.
    testFixturesApi(project(":core-data-api"))
    testFixturesImplementation(project(":core-data"))
    testFixturesImplementation(project(":core-offline"))
    testFixturesImplementation(testFixtures(project(":core-data")))
    testImplementation(testFixtures(project(":core-data")))
    testImplementation(testFixtures(project(":core-offline")))
    testImplementation(testFixtures(project(":core-contract")))
    // Follow-up, offline filter and storage-location tests write parts into the same store as the sets.
    testImplementation(testFixtures(project(":core-data-parts")))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}
