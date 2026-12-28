package ch.brickinventoryapp.dataremote.token

import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.redemption.RedemptionJob
import ch.brickinventoryapp.dataremote.redemption.RedemptionSource
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.AUTH_TOKEN_ENC
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.ORIGIN
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.security.pinKey

/**
 * Sign-out jobs from the stored ciphertext: the job needs no plaintext and goes only to the server of the token's
 * binding, never to another one.
 */
internal class StoredRedemption(
    private val disk: TokenDisk,
    private val mirrors: TokenMirrors,
    private val trust: DeviceTrust,
) : RedemptionSource {
    override suspend fun redemptionJob(): RedemptionJob? {
        val prefs = disk.readPrefs()
        val server = mirrors.serverUrlNow().ifBlank { return null }
        return jobFor(prefs, server, disk.detailValue(prefs, ORIGIN) ?: return null)
    }

    /**
     * For a token a server switch discards without it having been readable; only a readable session is signed
     * out (LoginViewModel). A legacy token without binding counts as bound to its address.
     */
    fun orphaned(prefs: Preferences, oldAddress: String): RedemptionJob? =
        if (oldAddress.isBlank()) null else jobFor(prefs, oldAddress, disk.detailValue(prefs, ORIGIN) ?: NetworkPolicy.origin(oldAddress))

    private fun jobFor(prefs: Preferences, server: String, origin: String?): RedemptionJob? {
        val secret = prefs[AUTH_TOKEN_ENC] ?: return null
        if (origin == null || origin != NetworkPolicy.origin(server)) return null
        return RedemptionJob(server, secret, pinKey(server)?.let(trust::pin), origin)
    }
}
