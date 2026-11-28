// Generates the app's Baseline Profile: start-up and the main tabs on an emulator that
// Gradle creates (`./gradlew :app:generateBaselineProfile`). A test module: it ships nothing.
plugins {
    alias(libs.plugins.brickinventory.android.test)
    alias(libs.plugins.baselineprofile)
}

android {
    namespace = "ch.brickinventoryapp.baselineprofile"
    defaultConfig.testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    targetProjectPath = ":app"

    // A full system image: the profile needs the shell to compile the app, which ATD lacks.
    testOptions.managedDevices.allDevices.create("pixel6Api34Profile", com.android.build.api.dsl.ManagedVirtualDevice::class.java) {
        device = "Pixel 6"
        apiLevel = 34
        systemImageSource = "aosp"
    }
}

baselineProfile {
    managedDevices += "pixel6Api34Profile"
    useConnectedDevices = false
}

dependencies {
    implementation(libs.androidx.test.ext.junit)
    implementation(libs.androidx.test.runner)
    implementation(libs.androidx.test.uiautomator)
    implementation(libs.androidx.benchmark.macro.junit4)
}
