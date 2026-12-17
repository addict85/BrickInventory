package ch.brickinventoryapp.security

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.security.KeyFactory
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.UUID

/**
 * The guest keys on the real AndroidKeyStore: the spec is accepted, the public half is the P-256 SPKI the server
 * reads (readKey in Web-App/src/devices/deviceChallenge.ts) and verifies a signature, a discarded key signs nothing.
 *
 * Counter-checks (not measurable locally, no emulator; CI job device-tests):
 *   KeystoreGuestKeys.create() with secp384r1 → red “the public key is P-256 …” (field size 384);
 *   discard() as a no-op → red “a discarded key signs nothing”.
 */
@RunWith(AndroidJUnit4::class)
class GuestKeysOnTheDeviceTest {

    private val id = "test-${UUID.randomUUID()}"
    private val keys = KeystoreGuestKeys()

    @After fun tearDown() = keys.discard(id)

    @Test
    fun thePublicKeyIsP256AndVerifiesTheSignature() {
        val spki = keys.create(id)!!
        val publicKey = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(spki)) as ECPublicKey
        assertEquals(256, publicKey.params.curve.field.fieldSize)
        val message = "BrickInventory-Request/2\nGET\n/api/v2/share/info".toByteArray()
        val sig = keys.signer(id).sign(message)!!
        val holds = Signature.getInstance("SHA256withECDSA").run {
            initVerify(publicKey)
            update(message)
            verify(sig)
        }
        assertTrue("the server would accept the proof", holds)
    }

    @Test
    fun aDiscardedKeySignsNothing() {
        keys.create(id)
        keys.discard(id)
        assertNull(keys.signer(id).sign(byteArrayOf(1)))
    }
}
