package ch.brickinventoryapp.buildlogic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The license rule of the app report (Licenses.kt) on POM entries as Maven Central and Google Maven write them:
 * the usual names map to SPDX, a free license passes in both distributions, Google's terms only in play and only
 * for Play services, and an unknown or missing license fails.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  `playOnly` true for every group → red "Google's terms ship only with Play services, only in play"
 *
 * Counter-checks (planned, verify in test phase):
 *   B  the `null in ids` check removed → red "an unknown license fails"
 *   C  `ids.any` turned into `ids.all` → red "one free license of several is enough"
 *   D  the Apache pattern without `\b` after the version → red "the names in POMs map to SPDX" (Apache 2 with an x)
 */
class LicensePolicyTest {
    private fun module(group: String, vararg licenses: PomLicense) = ShippedModule(group, "lib", "1.0", "lib", null, licenses.toList())

    private val apache = PomLicense("The Apache Software License, Version 2.0", "http://www.apache.org/licenses/LICENSE-2.0.txt")
    private val sdk = PomLicense("Android Software Development Kit License", "https://developer.android.com/studio/terms.html")
    private val epl = PomLicense("Eclipse Public License - v 2.0", "https://www.eclipse.org/legal/epl-2.0/")

    @Test
    fun `the names in POMs map to SPDX`() {
        assertEquals("Apache-2.0", spdxOf("Apache License, Version 2.0", null))
        assertEquals("Apache-2.0", spdxOf("Apache-2.0", "https://www.apache.org/licenses/LICENSE-2.0"))
        assertEquals("MIT", spdxOf("The MIT License", "https://opensource.org/licenses/MIT"))
        assertEquals("BSD-3-Clause", spdxOf("BSD-3-Clause", "https://opensource.org/licenses/BSD-3-Clause"))
        assertEquals("EPL-2.0", spdxOf(epl.name, epl.url))
        assertEquals("LicenseRef-Android-SDK", spdxOf(sdk.name, sdk.url))
        assertEquals(null, spdxOf("Apache 2x Commercial", null))
    }

    @Test
    fun `a free license ships in both distributions`() {
        for (d in Distribution.entries) assertEquals(emptyList<String>(), licenseProblems(module("androidx.core", apache), d))
    }

    @Test
    fun `Google's terms ship only with Play services, only in play`() {
        assertEquals(emptyList<String>(), licenseProblems(module("com.google.android.gms", sdk), Distribution.PLAY))
        assertEquals(1, licenseProblems(module("com.google.android.gms", sdk), Distribution.FOSS).size)
        assertEquals(1, licenseProblems(module("com.example.tracker", sdk), Distribution.PLAY).size)
    }

    @Test
    fun `a license incompatible with the AGPL fails`() {
        assertTrue(licenseProblems(module("org.example", epl), Distribution.FOSS).single().contains("EPL-2.0"))
    }

    @Test
    fun `one free license of several is enough`() =
        assertEquals(emptyList<String>(), licenseProblems(module("org.example", epl, apache), Distribution.FOSS))

    @Test
    fun `an unknown or missing license fails`() {
        assertTrue(licenseProblems(module("org.example", PomLicense("Proprietary", null)), Distribution.FOSS).single().contains("unknown"))
        assertTrue(licenseProblems(module("org.example"), Distribution.FOSS).single().contains("no license"))
    }

    @Test
    fun `the report is JSON with every module and its licenses`() {
        val json = licenseJson(listOf(ShippedModule("androidx.core", "core", "1.19.1", "Core \"Kotlin\"", "https://developer.android.com", listOf(apache))))
        assertEquals(
            """[
{"name":"Core \"Kotlin\"","module":"androidx.core:core","version":"1.19.1","url":"https://developer.android.com",""" +
                """"licenses":[{"id":"Apache-2.0","name":"The Apache Software License, Version 2.0",""" +
                """"url":"http://www.apache.org/licenses/LICENSE-2.0.txt"}]}
]
""",
            json,
        )
    }
}
