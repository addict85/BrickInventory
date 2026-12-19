// The finances area's repositories: values, price history and vouchers.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
}

android {
    namespace = "ch.brickinventoryapp.core.datafinances"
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
    // The server's error body of a voucher refusal (ErrorBody).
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
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}
