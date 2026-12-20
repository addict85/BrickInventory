// The Android base below every layer that core-model, as plain Kotlin, cannot hold: texts in all languages,
// fonts and images (one R class, ch.brickinventoryapp.resources.R) and the app's only Logcat writer (AppLog),
// whose gate is this module's BuildConfig.DEBUG. Neither knows Compose, so workers, vault and data layer use it.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
}

android {
    namespace = "ch.brickinventoryapp.resources"

    buildFeatures {
        // AppLog writes only in a debug build.
        buildConfig = true
    }
}

dependencies {
    // errorCodeText: which text resource names a server error code.
    api(project(":core-model"))
}
