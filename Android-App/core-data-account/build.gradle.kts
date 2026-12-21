// The account area's repositories: sign-in, devices, settings, household, management and the view over chosen
// accounts (AccountView). The device binding of the account (request key, step-up) stays in core-data: sign-out
// resets it, and core-data never knows an area module.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
}

android {
    namespace = "ch.brickinventoryapp.core.dataaccount"
    testFixtures.enable = true
    // The Robolectric tests read the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    api(project(":core-model"))
    // What it implements; the areas know only this.
    implementation(project(":core-data-api"))
    // Fetch and conflict rules: the base every area module shares.
    implementation(project(":core-data"))
    // Retrofit interfaces, safeCall and network state.
    implementation(project(":core-data-remote"))
    // Only internally: the repositories map the wire format to domain and view types.
    implementation(project(":core-contract"))
    // The offline store the repositories read from and write through.
    implementation(project(":core-offline"))
    // AccountRepositoryImpl logs a sign-out the server did not confirm.
    implementation(project(":core-resources"))
    // NetworkPolicy: whether the server address is HTTPS (sign-in, 'never expires').
    implementation(project(":core-network"))
    implementation(libs.kotlinx.coroutines.android)
    // Retrofit's own OkHttp is older than the one every other module resolves.
    implementation(libs.okhttp)
    implementation(libs.retrofit)

    // Factories without Hilt (test<Name>Repository) for the tests of every module above.
    testFixturesApi(project(":core-data-api"))
    testFixturesImplementation(project(":core-data"))
    testFixturesImplementation(project(":core-data-remote"))
    testFixturesImplementation(project(":core-offline"))
    testFixturesImplementation(testFixtures(project(":core-data")))
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    testImplementation(testFixtures(project(":core-data")))
    testImplementation(testFixtures(project(":core-offline")))
    testImplementation(testFixtures(project(":core-contract")))
    // AccountViewTest writes sets beside the view, ErrorCodeTest checks the vouchers' codes too.
    testImplementation(testFixtures(project(":core-data-collection")))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}
