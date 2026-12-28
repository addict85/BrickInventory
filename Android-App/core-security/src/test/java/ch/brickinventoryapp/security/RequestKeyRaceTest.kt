package ch.brickinventoryapp.security

import android.security.KeyStoreException
import android.security.keystore.KeyGenParameterSpec
import ch.brickinventoryapp.model.trust.SigningFailed
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.InputStream
import java.io.OutputStream
import java.security.InvalidKeyException
import java.security.Key
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyPairGeneratorSpi
import java.security.KeyStoreSpi
import java.security.PrivateKey
import java.security.Provider
import java.security.ProviderException
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Security
import java.security.Signature
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.util.Collections
import java.util.Date
import java.util.Enumeration
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * A signature that runs while the key is discarded or replaced, against a provider in memory under the Keystore's
 * name that stops exactly between reading the entry and handing it over; and what a device without attestation gets.
 *
 * Counter-checks (patches under test-counterchecks/, measured 27.12.2026):
 *   A  current() without @Synchronized → red „a signature during sign-out …“ (the deleted key signs again) and
 *      „a signature during a new sign-in …“ (the old key signs for the new access)
 *   B  drop() always true → red „a key that a sign-out removed …“
 *   C  no second attempt without the challenge → red „a device that cannot attest …“; a busy Keystore taken for
 *      one that cannot attest → red there too
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RequestKeyRaceTest {

    private val key = KeystoreRequestKey("test")

    @Before
    fun setUp() {
        Memory.reset()
        Security.addProvider(MemoryProvider())
    }

    @After
    fun tearDown() = Security.removeProvider(NAME)

    /** Signs on its own thread up to the read entry, lets [meanwhile] run as far as it can, then goes on. */
    private fun signingWhile(meanwhile: () -> Unit) {
        val gate = Memory.Gate().also { Memory.gate = it }
        val signer = Thread { runCatching { key.sign(MESSAGE) } }.apply { start() }
        assertTrue("the signature reads the key", gate.reached.await(WAIT, TimeUnit.SECONDS))
        Memory.gate = null
        val other = Thread(meanwhile).apply { start() }
        // Done, or waiting for the signature: both are fine, only the order inside matters.
        while (other.state != Thread.State.TERMINATED && other.state != Thread.State.BLOCKED) Thread.sleep(1)
        gate.open.countDown()
        signer.join()
        other.join()
    }

    @Test
    fun `a signature during sign-out does not bring the key back`() {
        key.createWithAttestation(MESSAGE)
        signingWhile { key.discard() }
        assertNull("no key, no signature", key.sign(MESSAGE))
    }

    @Test
    fun `a signature during a new sign-in leaves the new key in place`() {
        key.createWithAttestation(MESSAGE)
        signingWhile { key.createWithAttestation(MESSAGE) }
        val signature = key.sign(MESSAGE)!!
        val verified = Signature.getInstance("SHA256withECDSA").run {
            initVerify(Memory.public)
            update(MESSAGE)
            verify(signature)
        }
        assertTrue("signed with the key the server just bound", verified)
    }

    @Test
    fun `a key that a sign-out removed does not end the access, a broken current one does`() {
        // The signature holds the key already; the sign-out comes before the Keystore looks at it.
        Memory.entry = Unusable { key.discard() }
        assertFalse(failure().permanent)
        Memory.entry = Unusable { }
        assertTrue(failure().permanent)
    }

    @Test
    fun `a device that cannot attest gets a key without attestation, a busy one none`() {
        Memory.attest = { throw ProviderException("Failed to generate attestation certificate chain") }
        key.createWithAttestation(MESSAGE)
        assertNotNull("signs all the same", key.sign(MESSAGE))

        Memory.attest = { throw ProviderException("busy", busy()) }
        assertThrows(ProviderException::class.java) { key.createWithAttestation(MESSAGE) }
        assertNull("no unproven key instead", key.sign(MESSAGE))
    }

    /** A failure the framework itself marks as passing; the class has no public constructor. */
    private fun busy(): Throwable {
        val make = Class.forName("android.security.KeyStoreException").getConstructor(Int::class.java, String::class.java)
        return (-100..100).map { make.newInstance(it, "busy") as KeyStoreException }.first { it.isTransientFailure }
    }

    /** A key no provider can sign with; [asked] runs when one tries. */
    private class Unusable(private val asked: () -> Unit) : PrivateKey {
        override fun getAlgorithm(): String = "EC".also { asked() }
        override fun getFormat(): String? = null.also { asked() }
        override fun getEncoded(): ByteArray? = null.also { asked() }
    }

    private fun failure(): SigningFailed {
        try {
            key.sign(MESSAGE)
        } catch (e: SigningFailed) {
            assertTrue("${e.cause}", e.cause is InvalidKeyException)
            return e
        }
        fail("the key cannot sign")
        throw AssertionError()
    }

    /** The one entry of the Keystore. */
    private object Memory {
        class Gate {
            val reached = CountDownLatch(1)
            val open = CountDownLatch(1)
        }

        @Volatile var gate: Gate? = null

        @Volatile var entry: PrivateKey? = null

        @Volatile var public: PublicKey? = null

        /** Runs when a key with an attestation is made. */
        @Volatile var attest: () -> Unit = {}

        fun reset() {
            attest = {}
            gate = null
            entry = null
            public = null
        }
    }

    @Suppress("DEPRECATION") // The constructor with a text for the version is newer than minSdk.
    private class MemoryProvider : Provider(NAME, 1.0, "The Keystore in memory") {
        init {
            put("KeyStore.$NAME", MemoryKeyStore::class.java.name)
            put("KeyPairGenerator.EC", MemoryGenerator::class.java.name)
        }
    }

    class MemoryGenerator : KeyPairGeneratorSpi() {
        override fun initialize(keysize: Int, random: SecureRandom?) = Unit
        private var attested = false
        override fun initialize(params: AlgorithmParameterSpec?, random: SecureRandom?) {
            attested = (params as? KeyGenParameterSpec)?.attestationChallenge != null
        }
        override fun generateKeyPair(): KeyPair {
            if (attested) Memory.attest()
            val other = Security.getProviders("KeyPairGenerator.EC").first { it.name != NAME }
            return KeyPairGenerator.getInstance("EC", other).apply { initialize(256) }.generateKeyPair().also {
                Memory.entry = it.private
                Memory.public = it.public
            }
        }
    }

    class MemoryKeyStore : KeyStoreSpi() {
        override fun engineGetKey(alias: String?, password: CharArray?): Key? {
            val read = Memory.entry
            Memory.gate?.let {
                it.reached.countDown()
                it.open.await(WAIT, TimeUnit.SECONDS)
            }
            return read
        }
        override fun engineDeleteEntry(alias: String?) {
            Memory.entry = null
        }
        override fun engineLoad(stream: InputStream?, password: CharArray?) = Unit
        override fun engineGetCertificateChain(alias: String?): Array<Certificate>? = null
        override fun engineGetCertificate(alias: String?): Certificate? = null
        override fun engineGetCreationDate(alias: String?): Date? = null
        override fun engineSetKeyEntry(alias: String?, key: Key?, password: CharArray?, chain: Array<out Certificate>?) = Unit
        override fun engineSetKeyEntry(alias: String?, key: ByteArray?, chain: Array<out Certificate>?) = Unit
        override fun engineSetCertificateEntry(alias: String?, cert: Certificate?) = Unit
        override fun engineAliases(): Enumeration<String> = Collections.emptyEnumeration()
        override fun engineContainsAlias(alias: String?): Boolean = Memory.entry != null
        override fun engineSize(): Int = if (Memory.entry == null) 0 else 1
        override fun engineIsKeyEntry(alias: String?): Boolean = true
        override fun engineIsCertificateEntry(alias: String?): Boolean = false
        override fun engineGetCertificateAlias(cert: Certificate?): String? = null
        override fun engineStore(stream: OutputStream?, password: CharArray?) = Unit
    }

    private companion object {
        const val NAME = "AndroidKeyStore"
        const val WAIT = 10L
        val MESSAGE = "message".toByteArray()
    }
}
