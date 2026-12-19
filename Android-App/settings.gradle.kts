pluginManagement {
    // Convention plugins (brickinventory.android.*): the modules' shared Android block
    // lives there once instead of in every build.gradle.kts.
    includeBuild("build-logic")
    repositories {
        // Google's Android groups only from Google: a package of the same name from mavenCentral
        // or the plugin portal would not even be requested.
        exclusiveContent {
            forRepository { google() }
            filter { includeGroupByRegex("androidx\\..*"); includeGroupByRegex("com\\.android(\\..*)?"); includeGroupByRegex("com\\.google\\.android\\..*") }
        }
        google { content { includeGroupByRegex("com\\.android.*"); includeGroupByRegex("com\\.google.*"); includeGroupByRegex("androidx.*") } }
        // Google's copy of Central first: on shared CI runners Central answered 429 or broke off,
        // and Gradle does not fall through to the next repository on an error, only on a miss.
        // Checksums and signatures (verification-metadata.xml) check every file, whichever copy served it.
        maven("https://maven-central.storage-download.googleapis.com/maven2/") { name = "CentralMirror" }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        // As above: Google's groups only from Google, everything else only from Central (mirror, then origin);
        // no identically named package can sneak in through the second path.
        exclusiveContent {
            forRepository { google() }
            filter { includeGroupByRegex("androidx\\..*"); includeGroupByRegex("com\\.android(\\..*)?"); includeGroupByRegex("com\\.google\\.android\\..*") }
        }
        google { content { includeGroupByRegex("com\\.android.*"); includeGroupByRegex("com\\.google.*"); includeGroupByRegex("androidx.*") } }
        // Google's copy of Central first: on shared CI runners Central answered 429 or broke off,
        // and Gradle does not fall through to the next repository on an error, only on a miss.
        // Checksums and signatures (verification-metadata.xml) check every file, whichever copy served it.
        maven("https://maven-central.storage-download.googleapis.com/maven2/") { name = "CentralMirror" }
        mavenCentral()
    }
}

rootProject.name = "BrickInventoryManager"
include(":app")

// Dependencies only in this direction: app → feature-* → core-*; no area knows another. The allowed
// edges have one source: build-logic/…/edges/ModuleEdges.kt (task moduleEdgesCheck), described in docs/MODULES.md.
include(":core-model")
include(":core-log")
include(":core-ui-state")
include(":core-contract")
include(":core-resources")
include(":core-network")
include(":core-security")
include(":core-offline")
include(":core-data-api")
include(":core-data")
include(":core-data-account")
include(":core-data-collection")
include(":core-data-parts")
include(":core-data-finances")
include(":core-data-sync")
include(":core-data-share")
include(":core-services")
include(":core-auth")
include(":core-ui")
include(":core-ui-auth")
include(":core-ui-inventory")
include(":core-state")
include(":core-navigation")
include(":feature-login")
include(":feature-catalog")
include(":feature-collection")
include(":feature-parts")
include(":feature-finances")
include(":feature-account")
include(":feature-management")
include(":feature-share")
// Drives the built app on an emulator to generate its Baseline Profile; ships nothing.
include(":baselineprofile")
