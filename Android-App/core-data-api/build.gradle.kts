// What the areas see of the data layer: repository interfaces per area, the types they speak
// (queries, results, steps) and small rules without state. Plain Kotlin, no Android: no Retrofit,
// DataStore, Room or Hilt either; core-data implements it, and an area that names an implementation
// does not compile.
plugins {
    alias(libs.plugins.brickinventory.jvm.library)
    // The app's lint (checkDependencies) includes the module only with this plugin.
    alias(libs.plugins.android.lint)
}

dependencies {
    api(project(":core-model"))
    // Flow in the interfaces; every module that uses them brings coroutines itself.
    implementation(libs.kotlinx.coroutines.core)
}
