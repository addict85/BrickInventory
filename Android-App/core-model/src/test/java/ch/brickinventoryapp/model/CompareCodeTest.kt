package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.trust.CompareCode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.SecureRandom

/**
 * The app computes the same comparison code as the web app (shared/pairing-compare-code.json; the web
 * side runs the same corpus in test/devices/pairing-compare-code.test.js).
 *
 * Counter-checks:
 *   (a) the prefix `v1` changed in CompareCode.of → red “every case of the shared corpus …”
 *   (b) the `and UNSIGNED` dropped → red: cases whose first byte is ≥ 0x80 yield a negative remainder
 *   (c) padStart dropped in nonce → red “a nonce always has six digits”
 */
class CompareCodeTest {

    @Test
    fun `every case of the shared corpus yields the same six digits`() {
        val root = Json.parseToJsonElement(File("../../shared/pairing-compare-code.json").readText())
        val cases = root.jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 6)
        for (c in cases) {
            val text = { key: String -> c.getValue(key).jsonPrimitive.content }
            assertEquals(c.toString(), text("code"), CompareCode.of(text("fp"), text("nonce")))
        }
    }

    @Test
    fun `a nonce always has six digits`() {
        // A seeded generator that also yields small numbers: those need the leading zeros.
        val random = SecureRandom.getInstance("SHA1PRNG").apply { setSeed(7L) }
        repeat(2_000) { assertTrue(CompareCode.nonce(random).matches(Regex("\\d{6}"))) }
        assertEquals("070 079", CompareCode.readable("070079"))
    }
}
