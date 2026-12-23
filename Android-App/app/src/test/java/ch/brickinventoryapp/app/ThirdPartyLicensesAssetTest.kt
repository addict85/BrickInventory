package ch.brickinventoryapp.app

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.BuildConfig
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The license report reaches the app of its distribution: the asset of src/<distribution>/assets is in the merged
 * assets, names the libraries the app is built from, each with a license, and Google's libraries only in play.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  `assets.directories.add("src/…/assets")` removed from Distribution.kt → red "the report of this distribution is in the app"
 *
 * Counter-checks (planned, verify in test phase):
 *   B  the play asset copied over the foss one → red "Google's libraries are in play only" (run with -Pdistribution=foss)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ThirdPartyLicensesAssetTest {
    private val ctx = ApplicationProvider.getApplicationContext<Context>()

    private val modules: Map<String, JSONArray> by lazy {
        val all = JSONArray(ctx.assets.open("third_party_licenses.json").bufferedReader().use { it.readText() })
        (0 until all.length()).associate { all.getJSONObject(it).getString("module") to all.getJSONObject(it).getJSONArray("licenses") }
    }

    @Test
    fun `the report of this distribution is in the app`() {
        assertTrue(modules.keys.toString(), "androidx.core:core" in modules && "io.coil-kt.coil3:coil-core-android" in modules)
        assertEquals("every library names a license", emptyList<String>(), modules.filterValues { it.length() == 0 }.keys.toList())
    }

    @Test
    fun `Google's libraries are in play only`() {
        val google = modules.keys.filter { it.startsWith("com.google.mlkit:") || it.startsWith("com.google.android.gms:") }
        if (BuildConfig.DISTRIBUTION == "foss") assertEquals(emptyList<String>(), google) else assertTrue(google.isNotEmpty())
    }
}
