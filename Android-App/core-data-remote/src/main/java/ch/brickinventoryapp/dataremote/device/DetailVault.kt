package ch.brickinventoryapp.dataremote.device

import ch.brickinventoryapp.dataremote.LegacyNames
import ch.brickinventoryapp.security.TrustCipher
import ch.brickinventoryapp.security.VaultFinding
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Address, name and origin of the TokenStore, sign-out jobs, widget numbers and the redemption log: under the
 * key that only works unlocked and survives sign-out. null or LockedState means „not now“; never a fallback to
 * plaintext or to the pins' key.
 */
@Singleton
public class DetailVault @Inject constructor(private val trustCipher: TrustCipher) {
    internal fun encryptDetail(value: String, name: String): String? = trustCipher.encryptDetail(value, name)
    internal fun openDetail(secret: String, name: String): VaultFinding = trustCipher.openDetail(secret, name)

    /** Only for the takeover: this is how address and name lay in earlier versions (under the pins' key). */
    internal fun decryptOldDetail(secret: String, name: String): String? = trustCipher.decrypt(secret, INFO + name)

    private companion object {
        const val INFO = LegacyNames.DETAIL_BINDING
    }
}
