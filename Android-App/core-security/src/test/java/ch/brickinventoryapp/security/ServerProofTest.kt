package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.SecureRandom
import java.util.Base64

/**
 * The app's half of the server's proof: what goes out names the token without revealing it, and an answer counts
 * only for this nonce, this address and exactly the key shown. The server runs the same corpus
 * (shared/server-proof.json) in test/devices/server-proof-db.test.js.
 *
 * Counter-checks (measured 25.12.2026, patches in test-counterchecks/):
 *   A  the nonce left out of the message → red “every case of the shared corpus …”
 *   B  judge() without comparing the HMAC → red “an answer counts only for …”
 *   C  judge() accepting any key the proof names → red “a proof for another key …”
 *   D  the id made of K itself → red “nothing that goes out leads to the token”
 */
class ServerProofTest {

    /** Hands out fixed bytes as the nonce. */
    private class Fixed(private val bytes: ByteArray) : SecureRandom() {
        override fun nextBytes(target: ByteArray) = bytes.copyInto(target).let {}
    }

    private class Case(val token: String, val id: String, val nonce: String, val key: String, val spki: String, val proof: String) {
        fun request(token: String = this.token) = ServerProof(token, Fixed(Base64.getUrlDecoder().decode(nonce)))
        fun question(key: String = this.key, leaf: String = spki) =
            CertificateUnresolved(key, "root", CertificateUnresolved.Kind.FIRST_CONTACT, sheet = leaf, publicChain = true)
    }

    private val cases = Json.parseToJsonElement(File("../../shared/server-proof.json").readText())
        .jsonObject.getValue("cases").jsonArray.map { it.jsonObject }.map { c ->
            fun text(key: String) = c.getValue(key).jsonPrimitive.content
            Case(text("token"), text("id"), text("nonce"), "${text("host")}:${text("port")}", text("spki"), text("proof"))
        }

    @Test
    fun `every case of the shared corpus is accepted for exactly its server`() {
        assertTrue(cases.size >= 3)
        for (c in cases) {
            val r = c.request()
            assertEquals(c.id, r.id)
            assertEquals(c.nonce, r.nonce)
            assertEquals(c.key, ServerAnswer.Proven, r.judge(c.question(), c.spki, c.proof))
        }
    }

    @Test
    fun `an answer counts only for this nonce, address, sign-in and proof`() {
        val c = cases.first()
        val port = c.key.substringAfterLast(':')
        val host = c.key.substringBeforeLast(':')
        assertEquals("an old answer replayed", ServerAnswer.Unproven, ServerProof(c.token).judge(c.question(), c.spki, c.proof))
        assertEquals("another host", ServerAnswer.Unproven, c.request().judge(c.question(key = "x$host:$port"), c.spki, c.proof))
        assertEquals("another port", ServerAnswer.Unproven, c.request().judge(c.question(key = "$host:1$port"), c.spki, c.proof))
        assertEquals("another sign-in", ServerAnswer.Unproven, c.request(token = c.token + "0").judge(c.question(), c.spki, c.proof))
        for (wrong in listOf("", "kein base64 %", c.nonce, c.id, c.spki, c.proof.dropLast(4), cases[1].proof)) {
            assertEquals("“$wrong” is no proof", ServerAnswer.Unproven, c.request().judge(c.question(), c.spki, wrong))
        }
    }

    @Test
    fun `a proof for another key is an alarm, a key without its proof is nothing`() {
        val c = cases.first()
        val shown = cases[1].spki
        val answer = c.request().judge(c.question(leaf = shown), c.spki, c.proof)
        assertEquals("the proof names the server's real key", c.spki, (answer as ServerAnswer.OtherKey).key)
        // Whoever stands in between exchanges the key in the answer for their own.
        assertEquals(ServerAnswer.Unproven, c.request().judge(c.question(leaf = shown), shown, c.proof))
    }

    @Test
    fun `nothing that goes out leads to the token, and every request is fresh`() {
        val token = cases.first().token
        val k = java.security.MessageDigest.getInstance("SHA-256").digest(token.toByteArray()).joinToString("") { "%02x".format(it) }
        val a = ServerProof(token)
        for (sent in listOf(a.id, a.nonce)) {
            assertNotEquals(token, sent)
            assertNotEquals("the hash the server stores is the shared secret", k, sent)
        }
        assertNotEquals(a.nonce, ServerProof(token).nonce)
        assertEquals(32, Base64.getUrlDecoder().decode(a.nonce).size)
        assertEquals("the server finds the same row again", a.id, ServerProof(token).id)
    }
}
