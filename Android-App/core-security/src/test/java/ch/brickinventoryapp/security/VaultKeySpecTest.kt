package ch.brickinventoryapp.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.security.ProviderException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * What the Keystore is asked for when a vault creates its key: the specs handed to the generator, recorded
 * instead of a Keystore (Robolectric has none). A vault with the unlocked condition asks for
 * setUnlockedDeviceRequired on the StrongBox attempt and on the TEE fallback; with a screen lock it writes
 * under the `_sperre` alias only; the strict key asks for authentication, and an unlocked device, the enrolment watch
 * for biometrics alone, since only then the Keystore honours the fingerprint invalidation.
 *
 * Counter-checks (each alone, then reverted):
 *   A  generateVaultKey's fallback built with vaultSpec(alias, false) → red „both attempts carry the condition“
 *   B  generateVaultKey without setIsStrongBoxBacked(true) → red: the same test („StrongBox first“)
 *   C  writeKey() always through key() → red „with a lock the vault writes under the _sperre alias …“
 *   D  writeKey() ignoring deviceSecure() → red „without a lock the vault writes under its own alias …“
 *   E  strictSpec without setUnlockedDeviceRequired → red „the strict key …“
 *   F  enrollmentSpec also accepting AUTH_DEVICE_CREDENTIAL → red „the enrolment watch …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class VaultKeySpecTest {

    /** A Keychain whose keys come from [generateVaultKey]; StrongBox is missing, as on most devices. */
    private class RecordingKeychain : Keychain {
        val specs = mutableListOf<KeyGenParameterSpec>()
        private val keys = mutableMapOf<String, SecretKey>()
        override fun fetch(alias: String): SecretKey? = keys[alias]
        override fun generate(alias: String, onlyUnlocked: Boolean): SecretKey = generateVaultKey(alias, onlyUnlocked) { spec ->
            specs += spec
            if (spec.isStrongBoxBacked) throw ProviderException("no StrongBox")
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        }
        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private fun List<KeyGenParameterSpec>.summary() = map { Triple(it.keystoreAlias, it.isStrongBoxBacked, it.isUnlockedDeviceRequired) }

    @Test
    fun `both attempts carry the condition, StrongBox first`() {
        val chain = RecordingKeychain()
        chain.generate("t", onlyUnlocked = true)
        chain.generate("pins", onlyUnlocked = false)
        assertEquals(
            listOf(Triple("t", true, true), Triple("t", false, true), Triple("pins", true, false), Triple("pins", false, false)),
            chain.specs.summary(),
        )
        assertTrue(chain.specs.all { it.keySize == 256 && it.blockModes.toList() == listOf(KeyProperties.BLOCK_MODE_GCM) })
    }

    @Test
    fun `with a lock the vault writes under the _sperre alias, and only with the condition`() {
        val chain = RecordingKeychain()
        val vault = KeystoreTokenVault("t", onlyUnlocked = true, keychain = chain, deviceSecure = { true })
        val saved = vault.encrypt("bearer")
        assertTrue(saved.startsWith("l1:"))
        assertEquals(listOf(Triple("t_sperre", true, true), Triple("t_sperre", false, true)), chain.specs.summary())
        assertEquals("bearer", vault.decrypt(saved))
    }

    @Test
    fun `without a lock the vault writes under its own alias, still asking for the condition first`() {
        val chain = RecordingKeychain()
        val vault = KeystoreTokenVault("t", onlyUnlocked = true, keychain = chain, deviceSecure = { false })
        val saved = vault.encrypt("bearer")
        assertTrue(saved.startsWith("a1:"))
        assertEquals(listOf(Triple("t", true, true), Triple("t", false, true)), chain.specs.summary())
    }

    @Test
    fun `the strict key needs authentication and an unlocked device`() {
        val spec = strictSpec("strict")
        assertEquals("strict", spec.keystoreAlias)
        assertTrue("the strict key needs authentication", spec.isUserAuthenticationRequired)
        assertEquals(StrictLock.TIMEOUT_SECONDS, spec.userAuthenticationValidityDurationSeconds)
        assertEquals(KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL, spec.userAuthenticationType)
        assertTrue("the strict key works only unlocked", spec.isUnlockedDeviceRequired)
    }

    @Test
    fun `the enrolment watch accepts only biometrics, per use, and dies with a new fingerprint`() {
        val spec = enrollmentSpec("watch")
        assertTrue(spec.isUserAuthenticationRequired)
        assertEquals(
            "the screen lock as a second way would switch the invalidation off",
            KeyProperties.AUTH_BIOMETRIC_STRONG,
            spec.userAuthenticationType
        )
        assertEquals("a time window would let init fail for want of an authentication", 0, spec.userAuthenticationValidityDurationSeconds)
        assertTrue(spec.isInvalidatedByBiometricEnrollment)
    }
}
