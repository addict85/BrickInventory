package ch.brickinventoryapp.buildlogic

import com.android.build.api.dsl.TestExtension
import org.gradle.api.Plugin
import org.gradle.api.Project

/**
 * com.android.test with the app's SDK levels, Java 17 and detekt: a module that drives the
 * built app on a device (baselineprofile). It ships nothing, so neither coverage nor edges.
 */
class AndroidTestModuleConvention : Plugin<Project> {
    override fun apply(target: Project) {
        target.pluginFromCatalog("android.test")
        target.pluginManager.apply(DetektConvention::class.java)
        val android = target.extensions.getByType(TestExtension::class.java)
        android.compileSdk { version = release(Sdk.compileSdk) { minorApiLevel = Sdk.compileSdkMinor } }
        android.defaultConfig.minSdk = Sdk.minSdk
        android.defaultConfig.targetSdk = Sdk.targetSdk
        target.java17(android.compileOptions)
        target.guavaAtLeast()
        target.androidxAtLeast()
        target.lockClasspaths()
    }
}
