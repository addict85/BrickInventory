package ch.brickinventoryapp.data.account

import ch.brickinventoryapp.contract.DeviceKeyRequest
import ch.brickinventoryapp.data.api.DeviceApi
import ch.brickinventoryapp.data.repository.safeCall
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.security.RequestKeyStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Base64
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Nonce, a new attested key, deposit. A failure leaves the key in place: the server ignores proofs of an access
 * without a key, while a key thrown away after a lost answer would leave a bound access unsigned.
 */
@Singleton
internal class RequestBindingImpl @Inject constructor(
    private val api: DeviceApi,
    private val key: RequestKeyStore,
    @param:ApplicationScope private val scope: CoroutineScope,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : RequestBinding {

    override fun afterSignIn() {
        scope.launch { bind() }
    }

    /** @return whether the server took the key */
    internal suspend fun bind(): Boolean {
        val nonce = (safeCall { api.keyNonce() } as? Outcome.Success)?.data?.nonce ?: return false
        val challenge = catchUnlessCancelled { Base64.getUrlDecoder().decode(nonce) }.getOrNull() ?: return false
        val chain = withContext(io) { catchUnlessCancelled { key.createWithAttestation(challenge) }.getOrNull() }
        // Without attestation the keystore only gives the key's own certificate, which the server refuses.
        if (chain == null || chain.size < 2) return false
        val request = DeviceKeyRequest(chain = chain.map { Base64.getEncoder().encodeToString(it) }, purpose = PURPOSE)
        return safeCall { api.depositChain(request) } is Outcome.Success
    }

    private companion object {
        const val PURPOSE = "request"
    }
}
