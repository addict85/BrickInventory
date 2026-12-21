package ch.brickinventoryapp.dataremote.token

import ch.brickinventoryapp.dataapi.account.SwappedToken
import ch.brickinventoryapp.dataremote.api.RotationApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.util.NetworkPolicy
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** What TokenSwap asks of the server: one swap of [oldToken], nothing else of the account. */
internal fun interface TokenRotator {
    suspend fun rotate(oldToken: String): Outcome<SwappedToken>
}

/**
 * Synchronous on an IO thread, bypassing any OkHttp dispatcher (RotationApi). The origin comes from the request
 * that actually went: the new token is bound only to it.
 */
internal class ServerTokenRotator @Inject constructor(
    private val api: RotationApi,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : TokenRotator {
    override suspend fun rotate(oldToken: String): Outcome<SwappedToken> {
        var origin: String? = null
        val r = safeCall {
            withContext(io) { api.rotateToken("Bearer $oldToken").execute() }
                .also { origin = NetworkPolicy.origin(it.raw().request.url.toString()) }
        }
        return when (r) {
            is Outcome.Success -> Outcome.Success(SwappedToken(r.data.token, origin), state = r.state, buffered = r.buffered)
            is Outcome.Failure -> r
        }
    }
}
