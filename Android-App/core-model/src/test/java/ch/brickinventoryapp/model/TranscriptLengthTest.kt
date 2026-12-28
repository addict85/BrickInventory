package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.trust.Transcript
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Base64

/**
 * A typed-in fingerprint counts only with 32 hex characters (128 bits) from its end, the same
 * strength the full-hash QR code is chosen for; 24 hex would be within reach of key grinding.
 *
 * Counter-check: FINGERPRINT_TYPE_IN back to 24 → red “24 hex characters are too short”.
 */
class TranscriptLengthTest {

    private val bytes = ByteArray(32) { (it * 7 + 3).toByte() }
    private val fp = Base64.getEncoder().encodeToString(bytes)
    private val hex = bytes.joinToString("") { "%02X".format(it) }

    @Test
    fun `24 hex characters are too short, 32 match`() {
        assertEquals("24 hex characters are too short", Transcript.TOO_SHORT, Transcript.of(hex.takeLast(24), fp))
        assertEquals(Transcript.TOO_SHORT, Transcript.of(hex.takeLast(31), fp))
        assertEquals(Transcript.MATCHES, Transcript.of(hex.takeLast(32), fp))
        assertEquals(
            "grouped in blocks of four",
            Transcript.MATCHES,
            Transcript.of(hex.takeLast(32).chunked(4).joinToString(" ").lowercase(), fp)
        )
        assertEquals(Transcript.DOES_NOT_MATCH, Transcript.of("0".repeat(32), fp))
    }
}
