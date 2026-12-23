// Shares: the guest's view of someone else's share (own client per share server, guest key, stored
// access) and the owner's list of shares given. Above core-data: it shares its Retrofit interfaces,
// TLS rules and fetch helpers; core-data never knows it, no area sees past core-data-api.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.datashare"
    // testShares() and testOwnSharesRepository() for the tests of app and feature-account.
    testFixtures.enable = true
    // The Robolectric tests read the resources.
    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    api(project(":core-model"))
    // What it implements (ShareRepository, SharedContent, OwnSharesRepository).
    implementation(project(":core-data-api"))
    // The fetch helpers and the PDF reads.
    implementation(project(":core-data"))
    // ShareApi, OwnSharesApi, the base client and the server's TLS rules.
    implementation(project(":core-data-remote"))
    // Only internally: the repositories map the wire format to view types.
    implementation(project(":core-contract"))
    // The guest proof on each request (GuestProof).
    implementation(project(":core-network"))
    // Guest keys, token vault and pins of a share's server.
    implementation(project(":core-security"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)

    testFixturesImplementation(project(":core-data"))
    testFixturesImplementation(project(":core-data-remote"))
    testFixturesImplementation(project(":core-data-api"))
    testFixturesImplementation(project(":core-security"))
    testFixturesImplementation(testFixtures(project(":core-data")))
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    // testShares() builds ShareRepositoryImpl, whose account comes in as a Provider.
    testFixturesImplementation(libs.javax.inject)
    testImplementation(testFixtures(project(":core-data")))
    testImplementation(testFixtures(project(":core-contract")))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
}

// pitest (build-logic, Mutation.kt) on the guest's and the owner's share repositories; tests on Robolectric or the
// test server stay out.
mutation {
    targetClasses.add("ch.brickinventoryapp.datashare.*")
    excludedTests.addAll(listOf("ShareRepositoryTest", "GuestBindingTest", "ForeignHostsTest").map { "ch.brickinventoryapp.datashare.$it" })
    // Measured and rounded down: the goal of 80 is not reached yet; raise it with every test that kills more.
    threshold.set(70)
}
