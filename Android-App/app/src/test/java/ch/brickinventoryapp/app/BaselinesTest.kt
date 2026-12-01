package ch.brickinventoryapp.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * The baseline file only ever falls: a check is red above its value, green at or below it, and a
 * lowering run rewrites exactly the one key.
 *
 * Counter-checks (each alone, then reverted):
 *   `value <= limit` → `value < limit` in Baselines.ratchet → red “at the value it stays green”
 *   lowered() replacing every number instead of the key's → red “only the one key changes”
 */
class BaselinesTest {

    private val text = "{\n  \"a\": 5,\n  \"b\": 2.5\n}\n"

    @Test
    fun `at the value it stays green, above it is red`() {
        val limit = Baselines.values()["sourceReadingFunctions"] ?: error("key missing")
        Baselines.ratchet("sourceReadingFunctions", "probe", limit)
        Baselines.ratchet("sourceReadingFunctions", "probe", limit - 1)
        assertThrows(AssertionError::class.java) { Baselines.ratchet("sourceReadingFunctions", "probe", limit + 1) }
    }

    @Test
    fun `only the one key changes when lowering`() {
        assertEquals(mapOf("a" to 3.0, "b" to 2.5), Baselines.values(Baselines.lowered(text, "a", 3.0)))
        assertEquals(mapOf("a" to 5.0, "b" to 2.0), Baselines.values(Baselines.lowered(text, "b", 2.0)))
    }
}
