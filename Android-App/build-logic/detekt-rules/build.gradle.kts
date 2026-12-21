import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.dsl.KotlinVersion

// The project's own detekt rules (structure the compiler does not check). detekt 1.23 runs them
// with its own Kotlin 2.0 standard library, so this code may use no newer library API. Kotlin 2.5
// no longer compiles against API 2.0; the lowest it offers is 2.2, and compiling against the 2.0
// standard library (below) still refuses any newer call.
plugins {
    alias(libs.plugins.kotlin.jvm)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    explicitApi()
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        apiVersion.set(KotlinVersion.KOTLIN_2_2)
    }
}

// As in the convention's build file: coordinates here instead of under [libraries], the version the catalog's.
dependencies {
    compileOnly("io.gitlab.arturbosch.detekt:detekt-api:${libs.versions.detekt.get()}")
    testImplementation("io.gitlab.arturbosch.detekt:detekt-api:${libs.versions.detekt.get()}")
    testImplementation(libs.junit)
}

configurations.compileClasspath {
    resolutionStrategy.force("org.jetbrains.kotlin:kotlin-stdlib:${libs.versions.detektKotlin.get()}")
}

tasks.test {
    testLogging.exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
}
