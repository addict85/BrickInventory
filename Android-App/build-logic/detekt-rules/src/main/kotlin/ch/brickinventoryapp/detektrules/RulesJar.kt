package ch.brickinventoryapp.detektrules

import java.io.File

/**
 * Where this jar lies, for detekt's `--plugins`. Without a detekt type, so the convention plugin can load it
 * in Gradle, where detekt-api is missing.
 */
public object RulesJar {
    public val file: File get() = File(RulesJar::class.java.protectionDomain.codeSource.location.toURI())
}
