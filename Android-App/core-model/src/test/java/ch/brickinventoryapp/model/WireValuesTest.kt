package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.appearance.DesignOrNothing
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.RunStatus
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.json.BrickJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Values that come from the server or the store as text: a newer server or an older store may send what this
 * version does not know. Each falls back to a harmless default instead of breaking the whole answer, and the
 * spellings of earlier versions still read.
 *
 * Counter-checks (seen red):
 *   Condition.from() without `trim()` and ignoring case → red “a condition reads with spaces and in any case”
 *   AlarmDirection.from() without the v1 spelling → red “the direction reads its earlier German spelling”
 *   RunStatus.running without WAITING → red “an accepted job counts as running”
 *   DesignOrNothing reading an unknown design as Design.DEFAULT → red “an empty or unknown design is no information”
 *   StateSerializer writing value.name → red “each type writes the word the server reads”
 */
class WireValuesTest {

    @Test
    fun `a condition reads with spaces and in any case, an unknown one decodes as new`() {
        assertEquals(Condition.USED, Condition.from(" u "))
        assertEquals(Condition.NEW, Condition.from("N"))
        assertNull(Condition.from("x"))
        assertEquals(listOf(Condition.NEW), BrickJson.decodeFromString<List<Condition>>("""["sealed"]"""))
    }

    @Test
    fun `the direction reads its earlier German spelling, an unknown one decodes as below`() {
        assertEquals(AlarmDirection.OVER, AlarmDirection.from("ueber"))
        assertEquals(AlarmDirection.OVER, AlarmDirection.from(" Above "))
        assertEquals(listOf(AlarmDirection.BELOW), BrickJson.decodeFromString<List<AlarmDirection>>("""["sideways"]"""))
    }

    @Test
    fun `an accepted job counts as running, an unknown status does not`() {
        assertTrue(RunStatus.from("pending").running)
        assertTrue(RunStatus.from("running").running)
        assertEquals(RunStatus.UNKNOWN, RunStatus.from("paused"))
        assertFalse(RunStatus.from("").running)
    }

    @Test
    fun `unknown design, sort and error code fall back without failing`() {
        assertEquals(listOf(Design.DEFAULT), BrickJson.decodeFromString<List<Design>>("""["neon"]"""))
        assertEquals(SetSort.DEFAULT, SetSort.from("random"))
        assertEquals(SetSort.PRICE_ASCENDING, SetSort.from("price_asc"))
        assertNull("an unknown code is not branched on", ErrorCode.from("brand_new_code"))
    }

    @Test
    fun `each type writes the word the server reads`() {
        assertEquals("\"U\"", BrickJson.encodeToString(Condition.USED))
        assertEquals("\"above\"", BrickJson.encodeToString(AlarmDirection.OVER))
        assertEquals("\"pending\"", BrickJson.encodeToString(RunStatus.WAITING))
        assertEquals("\"werkbank\"", BrickJson.encodeToString(Design.WORKBENCH))
    }

    @Test
    fun `an empty or unknown design is no information`() {
        assertNull(BrickJson.decodeFromString(DesignOrNothing, "\"neon\""))
        assertNull(BrickJson.decodeFromString(DesignOrNothing, "null"))
        assertEquals(Design.GLOSSY, BrickJson.decodeFromString(DesignOrNothing, "\"hochglanz\""))
        assertEquals("null", BrickJson.encodeToString(DesignOrNothing, null))
    }
}
