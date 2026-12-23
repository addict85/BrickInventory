package ch.brickinventoryapp.buildlogic

/** A license as the POM names it, with the SPDX id it maps to (null: unknown). */
internal data class PomLicense(val name: String, val url: String?) {
    val spdx: String? get() = spdxOf(name, url)
}

/** One library on the release runtime classpath. */
internal data class ShippedModule(
    val group: String,
    val artifact: String,
    val version: String,
    val name: String,
    val url: String?,
    val licenses: List<PomLicense>,
)

/**
 * Licenses whose code may ship inside an AGPL-3.0-or-later app. LGPL-2.1 allows relicensing under the GPL,
 * hence its `-only` form counts too; EPL and GPL-2.0-only do not.
 */
internal val FREE_LICENSES: Set<String> = setOf(
    "Apache-2.0", "MIT", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Zlib", "CC0-1.0", "Unlicense", "MPL-2.0",
    "LGPL-2.1-only", "LGPL-2.1-or-later", "LGPL-3.0-only", "LGPL-3.0-or-later", "GPL-3.0-or-later", "AGPL-3.0-or-later",
)

/** Google's non-free terms: allowed only in `play`, and only for Play services, ML Kit and Sign in with Google. */
private val PLAY_ONLY = setOf("LicenseRef-Android-SDK", "LicenseRef-MLKit-Terms")
private val PLAY_GROUPS = listOf(
    "com.google.android.gms", "com.google.mlkit", "com.google.android.datatransport", "com.google.android.odml",
    "com.google.android.libraries.identity.googleid",
)

/**
 * Modules whose POM names no license or a wrong one, checked by reading the project's LICENSE file at that
 * version; the key includes the version, so an update is read again.
 */
private val OVERRIDES: Map<String, String> = mapOf(
    // The POM carries only the Apache header in a comment; the project's LICENSE is Apache 2.0.
    "com.google.zxing:core:3.6.0" to "Apache-2.0",
    // The POM links zetetic.net/sqlcipher/license: the Community Edition's three-clause BSD text.
    "net.zetetic:sqlcipher-android:4.22.0" to "BSD-3-Clause",
)

/** Maps the free-text names and addresses in POM files to SPDX ids; null when nothing fits. */
internal fun spdxOf(name: String, url: String?): String? {
    val n = name.lowercase().replace(Regex("\\s+"), " ")
    val u = url.orEmpty().lowercase()
    return when {
        "apache.org/licenses/license-2.0" in u || Regex("apache.*2(\\.0)?\\b").containsMatchIn(n) -> "Apache-2.0"
        n == "mit" || "mit license" in n || "opensource.org/licenses/mit" in u -> "MIT"
        "bsd-3-clause" in n || "bsd 3-clause" in n || "new bsd" in n || "revised bsd" in n || "bsd license 3" in n ||
            "opensource.org/licenses/bsd-3-clause" in u -> "BSD-3-Clause"
        "bsd-2-clause" in n || "bsd 2-clause" in n || "simplified bsd" in n || "opensource.org/licenses/bsd-2-clause" in u -> "BSD-2-Clause"
        "mozilla public license" in n && "2.0" in n -> "MPL-2.0"
        "lesser general public license" in n && "2.1" in n -> "LGPL-2.1-only"
        "lesser general public license" in n && "3" in n -> "LGPL-3.0-only"
        "cc0" in n -> "CC0-1.0"
        "unlicense" in n -> "Unlicense"
        "eclipse public license" in n && "2.0" in n -> "EPL-2.0"
        "eclipse public license" in n -> "EPL-1.0"
        "android software development kit license" in n || "developer.android.com/studio/terms" in u -> "LicenseRef-Android-SDK"
        "ml kit terms" in n || "developers.google.com/ml-kit/terms" in u -> "LicenseRef-MLKit-Terms"
        else -> null
    }
}

/**
 * What is wrong with a module for [distribution]: an unknown license, or none it may ship under. Several
 * licenses in one POM are alternatives, so one allowed is enough.
 */
internal fun licenseProblems(module: ShippedModule, distribution: Distribution): List<String> {
    val coordinates = "${module.group}:${module.artifact}:${module.version}"
    val ids = OVERRIDES[coordinates]?.let(::listOf) ?: module.licenses.map { it.spdx }
    if (ids.isEmpty()) return listOf("$coordinates: the POM names no license (read its LICENSE and add an override)")
    if (null in ids) {
        val unknown = module.licenses.filter { it.spdx == null }.joinToString { "${it.name} (${it.url})" }
        return listOf("$coordinates: unknown license $unknown (map it in spdxOf or add an override)")
    }
    val playOnly = distribution == Distribution.PLAY && PLAY_GROUPS.any { module.group == it || module.group.startsWith("$it.") }
    val ok = ids.any { it in FREE_LICENSES || (playOnly && it in PLAY_ONLY) }
    return if (ok) emptyList() else listOf("$coordinates: ${ids.joinToString(" OR ")} may not ship in ${distribution.id}")
}

/** What the screen names for [module]: an override replaces what the POM says, keeping the POM's address. */
private fun shownLicenses(module: ShippedModule): List<PomLicense> =
    OVERRIDES["${module.group}:${module.artifact}:${module.version}"]
        ?.let { listOf(PomLicense(it, module.licenses.firstOrNull()?.url)) }
        ?: module.licenses

/** The report the app's “Open-Source-Lizenzen” screen reads; plain JSON without a library. */
internal fun licenseJson(modules: List<ShippedModule>): String = modules.joinToString(",\n", "[\n", "\n]\n") { m ->
    val licenses = shownLicenses(m).joinToString(",") { l ->
        """{"id":${quoted(l.spdx ?: "")},"name":${quoted(l.name)},"url":${quoted(l.url ?: "")}}"""
    }
    """{"name":${quoted(m.name)},"module":${quoted("${m.group}:${m.artifact}")},"version":${quoted(m.version)},""" +
        """"url":${quoted(m.url ?: "")},"licenses":[$licenses]}"""
}

private fun quoted(s: String): String = buildString {
    append('"')
    for (c in s) when {
        c == '"' -> append("\\\"")
        c == '\\' -> append("\\\\")
        c < ' ' -> append("\\u%04x".format(c.code))
        else -> append(c)
    }
    append('"')
}
