// The rules by which the app talks to the server: guard interceptor,
// network policy, address check. Knows neither Room nor repositories nor Hilt;
// what the guard needs from the device (token, address) comes in via AccessState.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.network"

    buildFeatures {
        // NetworkPolicy's development flag reads this module's BuildConfig.DEBUG.
        buildConfig = true
    }
}

dependencies {
    api(project(":core-model"))
    // OkHttp only as implementation: no module above shall see it (as in core-data).
    implementation(libs.okhttp)
}

// pitest (build-logic, Mutation.kt): test strength measured 30.11.2026, rounded down; raise it with the score.
mutation {
    targetClasses.addAll("ch.brickinventoryapp.network.util.*", "ch.brickinventoryapp.network.di.*")
    threshold.set(80)
}
