package ch.brickinventoryapp.offline.room

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The index entries lie on the devices: a piece written today has to read like one written by an earlier
 * version, also outside ASCII, or a search finds only the rows stored since the update.
 *
 * Counter-check (2.1.2027, :core-offline:testDebugUnitTest): hexToken() with `b.toInt() shr 4` masked by 0x7
 *   → red „a piece reads as before, also outside ASCII“
 */
class SearchGramsTest {

    /** The formula the index was filled with before the table. */
    private fun asBefore(piece: String) = "g" + piece.toByteArray(Charsets.UTF_8).joinToString("") { "%02x".format(it) }

    @Test
    fun `a piece reads as before, also outside ASCII`() {
        for (piece in listOf("300", "a b", "äöü", "€–x", "\u0000\u007f\u0080", "日本語")) {
            assertEquals(asBefore(piece), searchGrams(piece))
        }
        assertEquals("g333030 g303031", searchGrams("3001"))
    }

    @Test
    fun `a field's pieces end at its border and a query holds the same pieces`() {
        assertEquals("g616263 g646566", searchGrams("abc\ndef"))
        assertEquals(searchGrams("3001"), gramQuery("3001"))
        assertNull("too short for a piece", gramQuery("30"))
    }
}
