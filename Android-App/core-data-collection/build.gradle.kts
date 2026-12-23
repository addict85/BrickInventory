// The areas' repositories above the base: the stock (sets, trash, wishlist, price alerts, set files, catalogue,
// set creation over the event stream, finances; loose parts, storage locations and minifigures in datacollection.parts) and
// the account (sign-in, devices, settings, household, management, AccountView; package datacollection.account). Only the app
// binds them and no area sees them, so one module per area bought lockfile upkeep, not a boundary.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    // The vouchers' refusal body (BalanceRefusal) is read with kotlinx.serialization.
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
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
    // NetworkPolicy (whether the server address is HTTPS), the placeholder address the guard rewrites to the
    // configured server (SetCreateSseClient), and the server's error body of a voucher refusal (ErrorBody).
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
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}

// pitest (build-logic, Mutation.kt) on the area repositories. Tests on Robolectric or the test server stay out:
// pitest's minions run neither (docs/CI.md).
mutation {
    targetClasses.addAll("ch.brickinventoryapp.datacollection.*", "ch.brickinventoryapp.datacollection.parts.*", "ch.brickinventoryapp.datacollection.account.*")
    excludedTests.addAll(
        listOf("ErrorCodeTest", "LogoutJobTest", "LogoutAtServerTest", "SignInRequestKeyTest").map { "ch.brickinventoryapp.datacollection.account.$it" } +
            listOf("SetCreateStreamTest", "DirectWriteOrderTest", "WithoutNetworkFilterTest", "PdfAndCsvFetchTest", "NewSetTileTest",
                "CacheAreaTest", "SetCreateUnreadableTest", "finances.VoucherRefusalsTest").map { "ch.brickinventoryapp.datacollection.$it" },
    )
    // Measured and rounded down: the goal of 80 is not reached yet; raise it with every test that kills more.
    threshold.set(61)
}
