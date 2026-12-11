// The app's session: server, sign-in, account settings, and the service
// that follows them across screens. Below core-state: state and
// scopes read the session, the session knows neither filters nor ViewModels.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.hilt)
}

android {
    namespace = "ch.brickinventoryapp.core.session"
    // A session without Hilt and a sign-out fake, for the tests above.
    testFixtures.enable = true
}

dependencies {
    api(project(":core-model"))
    implementation(project(":core-data-api"))
    implementation(project(":core-resources"))
    // Own flows (the session's StateFlow); without this entry Gradle resolves to an old version.
    implementation(libs.kotlinx.coroutines.android)

    testFixturesImplementation(project(":core-data-api"))
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    // SessionService's own steps are tested here with fakes for the scope above; 401, expiry and rights in core-state.
    testImplementation(project(":core-data"))
    testImplementation(testFixtures(project(":core-data")))
    testImplementation(project(":core-network"))
}

// This module's own tests alone, measured line coverage rounded down: it may rise, never sink. The root
// rule (koverVerifyApp over all modules) let code here go untested as long as other modules made up for it.
kover {
    reports {
        variant("app") {
            verify { rule { minBound(49) } }
        }
    }
}
