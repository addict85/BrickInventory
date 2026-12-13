package ch.brickinventoryapp.uistate

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Android's reason for a refused passkey query, short enough for a message: the last part of the type
 * and the trimmed text; an empty text leaves only the type, so a wrong fingerprint on the server shows.
 *
 * Counter-checks (each alone, seen red):
 *   without substringAfterLast('.') → red “the type keeps only its last part”
 *   without takeIf { isNotEmpty() } → red “a blank text leaves only the type” (trailing „: “)
 */
class PasskeyReasonTest {

    @Test
    fun `the type keeps only its last part, the text is trimmed`() {
        assertEquals(
            "TYPE_SECURITY_ERROR: RP ID cannot be validated",
            passkeyReason("androidx.credentials.TYPE_SECURITY_ERROR", "  RP ID cannot be validated "),
        )
        assertEquals(
            "TYPE_NO_CREDENTIAL",
            passkeyReason("android.credentials.GetCredentialException/TYPE_NO_CREDENTIAL", null),
        )
    }

    @Test
    fun `a blank text leaves only the type`() {
        assertEquals("TYPE_USER_CANCELED", passkeyReason("androidx.credentials.TYPE_USER_CANCELED", "   "))
    }
}
