package ch.brickinventoryapp.data.token

import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.data.device.DevicesStore
import ch.brickinventoryapp.data.redemption.RedemptionJob
import ch.brickinventoryapp.data.redemption.RedemptionSource
import ch.brickinventoryapp.data.token.TokenStore.Companion.AUTH_TOKEN_ENC
import ch.brickinventoryapp.data.token.TokenStore.Companion.ORIGIN
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.security.pinKey

/**
 * Sign-out jobs from the stored ciphertext: the job needs no plaintext and goes only to the server of the token's
 * binding, never to another one.
 */
internal class StoredRedemption(
    private val disk: TokenDisk,
    private val mirrors: TokenMirrors,
    private val device: DevicesStore,
) : RedemptionSource {
    override suspend fun redemptionJob(): RedemptionJob? {
        val plate = disk.readPrefs()
        val server = mirrors.serverUrlNow().ifBlank { return null }
        return jobFor(plate, server, disk.detailValue(plate, ORIGIN) ?: return null)
    }

    /**
     * For a token a server switch discards without it having been readable; only a readable session is signed
     * out (LoginViewModel). A legacy token without binding counts as bound to its address.
     */
    fun orphaned(plate: Preferences, oldAddress: String): RedemptionJob? =
        if (oldAddress.isBlank()) null else jobFor(plate, oldAddress, disk.detailValue(plate, ORIGIN) ?: NetworkPolicy.origin(oldAddress))

    private fun jobFor(plate: Preferences, server: String, origin: String?): RedemptionJob? {
        val secret = plate[AUTH_TOKEN_ENC] ?: return null
        if (origin == null || origin != NetworkPolicy.origin(server)) return null
        return RedemptionJob(server, secret, pinKey(server)?.let(device::pin), origin)
    }
}
