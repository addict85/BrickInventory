// The app's only Logcat writer (AppLog). A module of its own because its gate is this module's
// BuildConfig.DEBUG, which plain-Kotlin core-model cannot have, and because vault (core-security)
// and data layer both log without either knowing the network rules.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
}

android {
    namespace = "ch.brickinventoryapp.core.log"

    buildFeatures {
        // AppLog writes only in a debug build.
        buildConfig = true
    }
}
