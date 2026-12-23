plugins {
    // Built-in Kotlin: since AGP 9 com.android.application compiles Kotlin
    // itself — org.jetbrains.kotlin.android must no longer be applied
    // (otherwise leads to "extension 'kotlin' already registered").
    alias(libs.plugins.brickinventory.android.application)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.compose)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.roborazzi)
    alias(libs.plugins.baselineprofile)
}

// Screenshots next to the tests so that they can be checked in as reference.
// CI compares against them as soon as some are checked in, and
// records otherwise (android.yml, step „Bildschirmfotos vergleichen oder aufnehmen?“).
roborazzi {
    outputDir.set(file("src/test/screenshots"))
}

// PlayStorePhotoTest writes the store screenshots only on request (-Pplaystore=true, PLAYSTORE.md).
val playstore = providers.gradleProperty("playstore").getOrElse("false")
tasks.withType<Test>().configureEach { systemProperty("playstore", playstore) }

// The Hilt Gradle plugin (brickinventory.android.hilt) rewrites the @AndroidEntryPoint superclasses and passes its own
// processor flags to KSP; no internal Hilt flag is set here.

// DocsPhotoTest writes the README's app pictures only on request (-Pdocsphotos=true, docs/screenshots/android/).
val docsphotos = providers.gradleProperty("docsphotos").getOrElse("false")
tasks.withType<Test>().configureEach { systemProperty("docsphotos", docsphotos) }

ksp {
    arg("dagger.fastInit", "enabled")
}

android {
    // Robolectric reads the app's resources, fonts and manifest.
    testOptions.unitTests.isIncludeAndroidResources = true
    // The app's graphs with sample world and test ViewModels, for every test that runs a destination.
    testFixtures.enable = true
    // moduleEdgesCheck runs the same edge rule as the task moduleEdgesCheck.
    sourceSets.getByName("test").kotlin.directories.add("../build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/edges")
    // MorePageTest compares the page with the list the web page renders too (shared/more-menu.json).
    sourceSets.getByName("test").resources.directories.add("../../shared")

    namespace  = "ch.brickinventoryapp"

    // compileSdk, minSdk and targetSdk are set by brickinventory.android.application.
    defaultConfig {
        applicationId = "ch.brickinventoryapp"
        // versionCode/versionName from Git, signature and BrickInventory.apk: build-logic, AppRelease.kt.
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // shortcuts.xml cannot read the manifest placeholder; its intents need the package of this build.
        resValue("string", "application_id", "ch.brickinventoryapp")
    }

    // Device tests on an emulator that Gradle creates itself (android.yml, job
    // device-tests): ATD image without Play, only the debug variant, nothing signed.
    testOptions.managedDevices.allDevices.create("pixel6Api34", com.android.build.api.dsl.ManagedVirtualDevice::class.java) {
        device = "Pixel 6"
        apiLevel = 34
        systemImageSource = "aosp-atd"
        testedAbi = "x86_64"
    }

    buildTypes {
        // Its own package next to the release: a debug build (debuggable, run-as can read
        // its files) never replaces the signed app or reaches its data, and Play rejects it.
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
            resValue("string", "application_id", "ch.brickinventoryapp.debug")
            // en-XA (long, accented) and ar-XB (mirrored) for the overflow tests and by hand; never in the release.
            isPseudoLocalesEnabled = true
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    lint {
        // Lint runs on release builds and aborts on every finding, warnings included: no
        // baseline, what is reported gets fixed.
        checkReleaseBuilds = true
        abortOnError = true
        warningsAsErrors = true
        // A run here checks all modules as if they were one: resources from
        // core-resources count as used when an area reads them.
        checkDependencies = true
    }

    packaging {
        jniLibs {
            // Uncompressed, AGP aligns the .so in the archive to 16 KB; legacy packaging
            // would only move the problem into the device's file system.
            useLegacyPackaging = false
        }
        // Only libandroidx.graphics.path.so (via Compose) cannot be stripped. Add more
        // if the build reports „Unable to strip the following libraries…“.
        jniLibs.keepDebugSymbols += setOf(
            "**/libandroidx.graphics.path.so"
        )
    }
    // The language switches inside the app (AppLanguage); in the app bundle all
    // languages must therefore be in the base APK, otherwise the others' texts would be missing.
    bundle {
        language {
            enableSplit = false
        }
    }

    buildFeatures {
        // BuildConfig is needed for BuildConfig.DEBUG (logging only in the debug build)
        buildConfig = true
        // Only for application_id (shortcuts.xml).
        resValues = true
    }
}

// play (default) or foss: -Pdistribution=foss builds the app without Google Play services (build-logic,
// Distribution.kt; docs/REPRODUCIBLE-BUILDS.md). Sources, assets and lock file follow it there.
val distribution = providers.gradleProperty("distribution").getOrElse("play")

// Release and debug drop the profile receiver (LibraryComponentsTest reads the debug manifest);
// benchmarkRelease and nonMinifiedRelease read src/release as well and need it.
androidComponents.onVariants { variant ->
    if (variant.buildType in setOf("release", "debug")) {
        variant.sources.manifests.addStaticManifestFile("src/shipped/AndroidManifest.xml")
    }
    // ML Kit's model download and the removal of what Play services export.
    if (distribution == "play") variant.sources.manifests.addStaticManifestFile("src/play/AndroidManifest.xml")
}

// Pin DataStore to the catalog's version: a transitive bump would yield
// an APK different from the checked one. The 16 KB alignment is measured by `tools/apk-alignment.py`
// on the built APK.
val datastore = libs.versions.datastore.get()
configurations.configureEach {
    resolutionStrategy {
        listOf(
            "datastore", "datastore-android", "datastore-core", "datastore-core-android",
            "datastore-preferences", "datastore-preferences-android",
        ).forEach { force("androidx.datastore:$it:$datastore") }
    }
}

dependencies {
    // The app assembles: navigation, Hilt entry point, widget. Everything else
    // lives in the modules below.
    implementation(project(":core-model"))
    implementation(project(":core-ui-state"))
    implementation(project(":core-resources"))
    implementation(project(":core-data"))
    // The transport below core-data: the Hilt graph binds token, device stores and clients from it.
    implementation(project(":core-data-remote"))
    // The area repositories: the app's Hilt graph binds them to the interfaces of core-data-api.
    implementation(project(":core-data-collection"))
    implementation(project(":core-data-sync"))
    implementation(project(":core-data-share"))
    implementation(project(":core-data-api"))
    // NetworkPolicy.
    implementation(project(":core-network"))
    implementation(project(":core-security"))
    implementation(project(":core-ui"))
    implementation(project(":core-ui-inventory"))
    implementation(project(":core-auth"))
    implementation(project(":core-ui-shell"))
    implementation(project(":core-state"))
    implementation(project(":feature-login"))
    implementation(project(":feature-collection"))
    implementation(project(":feature-parts"))
    implementation(project(":feature-catalog"))
    implementation(project(":feature-finances"))
    implementation(project(":feature-account"))
    implementation(project(":feature-management"))
    implementation(project(":feature-share"))
    testImplementation(testFixtures(project(":core-state")))
    // The guest's repository as the app builds it (testShares).
    testImplementation(testFixtures(project(":core-data-share")))
    // Photo studio, sample images and recorded image requests (core-ui testFixtures).
    testImplementation(testFixtures(project(":core-ui")))
    // The fixtures compile against what the unit tests bring anyway; compileOnly, so the device
    // tests (which see test fixtures too) get no Robolectric or test server on their classpath.
    testFixturesCompileOnly(testFixtures(project(":core-state")))
    testFixturesCompileOnly(platform(libs.androidx.compose.bom))
    for (lib in listOf(libs.robolectric, libs.androidx.ui.test.junit4, libs.androidx.test.ext.junit,
        libs.androidx.navigation.compose, libs.coil.compose, libs.hilt.android)) {
        testFixturesCompileOnly(lib)
    }
    for (m in listOf(":core-model", ":core-ui-state", ":core-resources", ":core-data-api", ":core-data", ":core-data-remote", ":core-network", ":core-security", ":core-data-sync", ":core-ui", ":core-auth", ":core-ui-shell", ":core-offline",
        ":core-state", ":feature-collection", ":feature-parts", ":feature-finances", ":feature-account", ":feature-share")) {
        testFixturesCompileOnly(project(m))
    }
    // The same lower bounds as for the module's other classpaths (build-logic, androidxAtLeast).
    for (lib in listOf(libs.androidx.arch.core.common, libs.androidx.arch.core.runtime, libs.androidx.tracing,
        libs.androidx.emoji2, libs.androidx.emoji2.views.helper, libs.androidx.activity.ktx)) {
        constraints.add("testFixturesCompileOnly", lib)
    }
    constraints.add("testFixturesCompileOnly", "com.google.guava:guava:${libs.versions.guavaAtLeast.get()}")
    // The test servers respond in wire format.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    // The offline photo puts a real waiting change into the store.
    testImplementation(project(":core-offline"))
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    // The device tests drive the screens through Compose's test rule (SetupOnTheDeviceTest, CoreFlowsOnTheDeviceTest).
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.ui.test.junit4)
    // DevicesProtectionTest builds the TokenStore on its own DataStore.
    testImplementation(libs.androidx.datastore)
    implementation(libs.androidx.core.ktx)
    // Splash screen instead of a white window on cold start (MainActivity.installSplashScreen).
    implementation(libs.androidx.core.splashscreen)
    // Installs the Baseline Profile on devices without Play's cloud profiles (sideloaded APK).
    implementation(libs.androidx.profileinstaller)
    baselineProfile(project(":baselineprofile"))
    // junit, org.json, coroutines-test and mockwebserver: brickinventory.android.unittests.
    // Compose BOM and the compose group (ui, material3, hilt-navigation-compose,
    // coil-compose …): brickinventory.android.compose; Hilt: …android.hilt.
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.navigation.compose)

    // Network and DataStore come with core-data and the features;
    // only what app/src/main imports itself is listed here.
    // The scanners' engine of either distribution takes CameraX frames (FrameReader in core-ui).
    implementation(libs.bundles.camera)
    // Google Play services only in play: ML Kit reads codes and text (src/play/…/DistributionModule.kt), and the
    // Credential Manager finds Play's passkey provider before Android 14. foss uses ZXing from core-ui.
    if (distribution == "play") {
        implementation(libs.mlkit.barcode)
        implementation(libs.mlkit.textrec)
        implementation(libs.androidx.credentials.play.services)
    }
    implementation(libs.kotlinx.serialization.json)
    // WorkManager: the hourly fetch of the triggered price alerts.
    // No native library — the 16 KB alignment stays untouched.
    implementation(libs.androidx.work)
    // HiltWorkerFactory in BrickInventoryApp, @HiltWorker on the widget worker.
    implementation(libs.androidx.hilt.work)
    ksp(libs.androidx.hilt.compiler)
    // Per-app language switching (AppCompatDelegate.setApplicationLocales)
    implementation(libs.androidx.appcompat)
    implementation(libs.kotlinx.coroutines.android)

    // graphics-path would come via Compose in a 1.0.x version with a 4 KB aligned .so.
    // Raised directly instead of via the BOM, which would shift the whole UI.
    implementation(libs.androidx.graphics.path)

    // Without this artifact Coil 3 does not load from the network, and without an error message:
    // the image areas would stay empty.
    implementation(libs.coil.network.okhttp)

    debugImplementation(libs.androidx.ui.tooling)

    // Home screen widget (widget/).
    implementation(libs.glance.appwidget)
    implementation(libs.glance.material3)

    // UI tests on the JVM: Robolectric, Compose test rule including
    // accessibility checks (ATF) and Roborazzi for the screenshots.
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.androidx.ui.test.junit4)
    testImplementation(libs.androidx.ui.test.junit4.accessibility)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.roborazzi.junit.rule)
    // PreviewGoldensTest: the areas' @Previews against their recorded images.
    testImplementation(libs.composable.preview.scanner)
    debugImplementation(libs.androidx.ui.test.manifest)
}
