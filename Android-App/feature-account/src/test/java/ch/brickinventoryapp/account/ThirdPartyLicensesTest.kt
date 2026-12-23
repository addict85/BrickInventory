package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.screens.LICENSES_LIST
import ch.brickinventoryapp.account.ui.screens.ThirdPartyLicensesDialog
import ch.brickinventoryapp.account.ui.screens.parseShippedLibraries
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * „Open-Source-Lizenzen“ on the report the build writes (build-logic, Licenses.kt): every library with its
 * license, Google's own terms by name instead of a LicenseRef id, a project page only for https, and a sentence
 * instead of an empty list when a local build carries no report.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  the https filter on `url` removed → red there (the http page survives)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  parseShippedLibraries() keeping LicenseRef ids → red "the report reads as libraries with their licenses"
 *   C  the `libraries.isEmpty()` item removed → red "without a report the dialog says so"
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class ThirdPartyLicensesTest {
    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private val report = """[
{"name":"Core Kotlin Extensions","module":"androidx.core:core-ktx","version":"1.19.1","url":"https://developer.android.com/jetpack/androidx/releases/core","licenses":[{"id":"Apache-2.0","name":"The Apache Software License, Version 2.0","url":"http://www.apache.org/licenses/LICENSE-2.0.txt"}]},
{"name":"play-services-basement","module":"com.google.android.gms:play-services-basement","version":"18.5.0","url":"http://developer.android.com/","licenses":[{"id":"LicenseRef-Android-SDK","name":"Android Software Development Kit License","url":"https://developer.android.com/studio/terms.html"}]}
]"""

    @Test
    fun `the report reads as libraries with their licenses`() {
        val libraries = parseShippedLibraries(report)
        assertEquals(listOf("Core Kotlin Extensions", "play-services-basement"), libraries.map { it.name })
        assertEquals(listOf(listOf("Apache-2.0"), listOf("Android Software Development Kit License")), libraries.map { it.licenses })
        assertEquals(listOf("https://developer.android.com/jetpack/androidx/releases/core", null), libraries.map { it.url })
    }

    @Test
    fun `the dialog shows every library with its license`() {
        compose.setContent { BrickInventoryManagerTheme { ThirdPartyLicensesDialog(parseShippedLibraries(report)) {} } }
        compose.onNodeWithTag(LICENSES_LIST).performScrollToNode(hasText("play-services-basement 18.5.0"))
        compose.onAllNodesWithText("Apache-2.0").assertCountEquals(1)
        compose.onAllNodesWithText(ctx.getString(R.string.licenses_project_page, "Core Kotlin Extensions")).assertCountEquals(1)
        compose.onAllNodesWithText(ctx.getString(R.string.licenses_project_page, "play-services-basement")).assertCountEquals(0)
    }

    @Test
    fun `without a report the dialog says so`() {
        compose.setContent { BrickInventoryManagerTheme { ThirdPartyLicensesDialog(emptyList()) {} } }
        compose.onAllNodesWithText(ctx.getString(R.string.licenses_missing)).assertCountEquals(1)
    }
}
