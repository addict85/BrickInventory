package ch.brickinventoryapp.dataremote.client

import ch.brickinventoryapp.dataapi.session.ExpiryReason
import ch.brickinventoryapp.dataremote.device.TokenMirror
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.network.di.AccessState
import java.io.IOException

/**
 * The device's access situation. The values come from the in-memory mirror of the
 * TokenStore; only at cold start is the disk waited for, without
 * runBlocking (TokenStore.waitOnStart).
 */
internal class DevicesAccess(private val prefs: TokenMirror) : AccessState {
    // Always wait, not only without a mirror value: only afterwards is the old
    // state of the user CAs reset too. After the cold start it returns immediately.
    private fun ready() = prefs.waitOnStart()

    // A QR pairing already talks to the new server; the token stays bound to its
    // origin and does not go there (ServerGuard.setHeaders).
    override fun serverUrl(): String {
        ready()
        return prefs.pairingTargetState.value ?: prefs.serverUrlState.value.orEmpty()
    }

    // Locked the mirror holds a placeholder: the request fails like a network error and is
    // retried later, instead of going out without a token and reading as „signed out“.
    override fun token(): String {
        ready()
        val token = prefs.authTokenState.value.orEmpty()
        if (token == TokenStore.TOKEN_WIPED) {
            prefs.restoreAfterLock()
            throw IOException("Device locked")
        }
        return token
    }
    override fun tokenOrigin(): String? {
        ready()
        return prefs.tokenOriginState.value
    }
    override fun generation(): Long {
        ready()
        return prefs.tokenGeneration()
    }
}

/** A refused request proof: only a new sign-in binds this device's key, the person should hear that. */
internal fun expiryReason(code: ErrorCode?): ExpiryReason = when (code) {
    ErrorCode.REQUEST_PROOF_REQUIRED, ErrorCode.REQUEST_PROOF_INVALID -> ExpiryReason.DEVICE_UNBOUND
    else -> ExpiryReason.TOKEN
}
