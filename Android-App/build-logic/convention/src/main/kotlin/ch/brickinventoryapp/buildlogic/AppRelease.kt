package ch.brickinventoryapp.buildlogic

import com.android.build.api.artifact.SingleArtifact
import com.android.build.api.dsl.ApplicationExtension
import com.android.build.api.variant.ApplicationAndroidComponentsExtension
import com.android.build.api.variant.HostTestBuilder
import org.gradle.api.GradleException
import org.gradle.api.Project
import java.io.File

/**
 * Version, signature and file name of the app, in one place for the app module (MODULES.md): its script then
 * names only what is the app's own (namespace, dependencies, lint). Applied by brickinventory.android.application.
 */
internal fun Project.appRelease(android: ApplicationExtension) {
    val (code, name) = gitVersion()
    android.defaultConfig.versionCode = code
    android.defaultConfig.versionName = name
    releaseSigning(android)
    val components = extensions.getByType(ApplicationAndroidComponentsExtension::class.java)
    // Debug builds with a fixed version: from Git the manifest tasks would be stale after every commit;
    // versionCode 1 lies below every release, so a debug build never updates over one.
    components.onVariants(components.selector().withBuildType("debug")) { variant ->
        variant.outputs.forEach { it.versionCode.set(1); it.versionName.set("debug") }
    }
    // The Baseline Profile plugin adds these build types for its generator; their unit tests repeat the release ones.
    for (type in listOf("benchmarkRelease", "nonMinifiedRelease")) {
        components.beforeVariants(components.selector().withBuildType(type)) {
            it.hostTests[HostTestBuilder.UNIT_TEST_TYPE]?.enable = false
        }
    }
    releaseApkName(components)
}

/**
 * Same state, same version: versionName from `git describe` (tag android-v*, the app's own; v* are the web
 * app's releases), versionCode a base plus the number of commits. The base lies above the earlier clock-based
 * codes, otherwise an update would be a downgrade.
 * CI clones the full history (android.yml: fetch-depth: 0); `buildVersionName`/`buildVersionCode` override.
 */
private fun Project.gitVersion(): Pair<Int, String> {
    fun git(vararg args: String): String? = runCatching {
        val run = providers.exec { it.commandLine("git", *args); it.isIgnoreExitValue = true }
        if (run.result.get().exitValue == 0) run.standardOutput.asText.get().trim().ifEmpty { null } else null
    }.getOrNull()
    val commits = git("rev-list", "--count", "HEAD")?.toIntOrNull()
    val name = findProperty("buildVersionName") as String?
        ?: git("describe", "--tags", "--match", "android-v[0-9]*")?.removePrefix("android-v")
        ?: commits?.let { n -> "$n-g${git("rev-parse", "--short", "HEAD") ?: "0"}" }
        ?: "0.0.0-ohne-git"
    val code = (findProperty("buildVersionCode") as String?)?.toIntOrNull() ?: (VERSION_CODE_BASE + (commits ?: 0))
    return code to name
}

/**
 * Signature from environment variables or ~/.gradle/gradle.properties, never from a file in the project: it
 * would end up in the repository with the next `git add -A`. Without values the APK stays unsigned, so a local
 * build does not fail on it; a hard-coded password would only look protected.
 */
private fun Project.releaseSigning(android: ApplicationExtension) {
    // The German names of earlier versions still count, so an existing release setup keeps signing.
    fun value(environment: String, property: String, oldEnvironment: String? = null, oldProperty: String? = null): String? =
        System.getenv(environment) ?: providers.gradleProperty(property).orNull
            ?: oldEnvironment?.let(System::getenv) ?: oldProperty?.let { providers.gradleProperty(it).orNull }
    val keyFile = value("BRICK_KEYSTORE_PATH", "brickKeystorePath", "BRICK_KEYSTORE_PFAD", "brickKeystorePfad")
        ?.takeIf { it.isNotBlank() }?.let { file(it) } ?: return
    // Set but not there is a typo or a missing secret; an unsigned APK would only show it at the installation.
    if (!keyFile.isFile) throw GradleException("BRICK_KEYSTORE_PATH names $keyFile, which does not exist: nothing to sign the release with")
    val release = android.signingConfigs.create("release") {
        it.storeFile = keyFile
        it.storePassword = value("BRICK_KEYSTORE_PASSWORD", "brickKeystorePassword", "BRICK_KEYSTORE_PASSWORT", "brickKeystorePasswort")
        it.keyAlias = value("BRICK_KEY_ALIAS", "brickKeyAlias")
        it.keyPassword = value("BRICK_KEY_PASSWORD", "brickKeyPassword", "BRICK_KEY_PASSWORT", "brickKeyPasswort")
        // As in CI (apksigner): no v1, which no device from minSdk 30 checks; v3 for a later key rotation.
        it.enableV1Signing = false
        it.enableV2Signing = true
        it.enableV3Signing = true
    }
    android.buildTypes.getByName("release").signingConfig = release
}

/**
 * The release APK also as BrickInventory.apk next to it; the original stays, output-metadata.json points to
 * it. Only Gradle assigns the name, the workflows check it (release-guard.js).
 */
private fun Project.releaseApkName(components: ApplicationAndroidComponentsExtension) {
    components.onVariants(components.selector().withBuildType("release")) { variant ->
        val apkDir = variant.artifacts.get(SingleArtifact.APK)
        val copy = tasks.register("copyReleaseApkAsBrickInventory") { task ->
            task.inputs.files(apkDir.map { it.asFileTree.matching { f -> f.exclude("BrickInventory.apk") } })
            task.outputs.file(apkDir.map { it.file("BrickInventory.apk") })
            task.doLast {
                val dir = apkDir.get().asFile
                val target = File(dir, "BrickInventory.apk")
                // Signed before unsigned: after a key change the installable one wins, not the newest.
                val built = File(dir, "app-release.apk").takeIf { it.isFile }
                    ?: File(dir, "app-release-unsigned.apk").takeIf { it.isFile }
                    ?: dir.listFiles { f -> f.name.endsWith(".apk") && f.name != target.name }?.maxByOrNull { it.lastModified() }
                if (built != null) built.copyTo(target, overwrite = true)
            }
        }
        val pack = "package${variant.name.replaceFirstChar { it.uppercase() }}"
        tasks.matching { it.name == pack }.configureEach { it.finalizedBy(copy) }
    }
}

private const val VERSION_CODE_BASE = 200_000_000
