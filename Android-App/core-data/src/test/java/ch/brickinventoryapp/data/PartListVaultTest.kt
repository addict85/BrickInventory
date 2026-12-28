package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.util.PartListVault
import ch.brickinventoryapp.security.StoreCipher
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

/**
 * The exported parts list lies on disk only encrypted; the provider reads it back, another key does not.
 *
 * Counter-check: PartListVault's write stores the plaintext → red “the parts list lies on disk only encrypted”.
 */
class PartListVaultTest {

    @Test
    fun `the parts list lies on disk only encrypted`() {
        val intern = File(System.getProperty("java.io.tmpdir"), "bim-teileliste-${System.nanoTime()}")
        try {
            val key = ByteArray(32) { it.toByte() }
            val pdf = "%PDF-1.7 Teileliste 3001 rot x4".toByteArray()
            val file = PartListVault(StoreCipher { key.copyOf() }).put(intern, null, pdf)
            val onDisk = file.readBytes()
            assertFalse("plain text on disk", onDisk.decodeToString(throwOnInvalidSequence = false).contains("Teileliste 3001"))
            assertArrayEquals("the provider reads it back", pdf, PartListVault(StoreCipher { key.copyOf() }).read(intern))
            assertNull(
                "unreadable under another key",
                PartListVault(StoreCipher { ByteArray(32) { 7 } }).read(intern)
            )
        } finally {
            intern.deleteRecursively()
        }
    }
}
