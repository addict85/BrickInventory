package ch.brickinventoryapp.ui

import ch.brickinventoryapp.ui.components.groupTranscriptIn
import ch.brickinventoryapp.ui.components.transcriptChars
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The fingerprint field groups the input in blocks of four, like the web app's check code, and
 * counts only what counts; the cursor stays behind the same typed character.
 *
 * Counter-checks:
 *   A  groupTranscriptIn() without `chunked(GROUP).joinToString(" ")` → red “the transcript is
 *      grouped in blocks of four …”
 *   B  cursor back to `before` (without the inserted spaces) → red there
 *      ("3FA2 B" with cursor at 5 instead of 6)
 */
class TranscriptShapeTest {

    @Test
    fun `the transcript is grouped in blocks of four, the cursor stays behind the same character`() {
        assertEquals("3FA2 B" to 6, groupTranscriptIn("3fa2b", 5))
        assertEquals("3FA" to 2, groupTranscriptIn("3fa", 2))
        assertEquals("3FA2 81C0 7" to 6, groupTranscriptIn("3F:A2:81C07", 7))
        assertEquals("3FA2" to 0, groupTranscriptIn(" 3f a2", 0))
        val base64 = "Hn4QkHjv0R6m0V4Qn8yJbM1C8dV2wP1o3aY6m2+qF0E="
        assertEquals("pasted Base64 stays", base64 to 3, groupTranscriptIn(base64, 3))
    }

    @Test
    fun `counting ignores colons and spaces`() {
        assertEquals(16, transcriptChars("AB:CD:EF:01:23:45:67:89"))
        assertEquals(4, transcriptChars(" 3f a2 "))
    }
}
