package ch.brickinventoryapp.data.api

import ch.brickinventoryapp.contract.TokenRotation
import retrofit2.http.Header
import retrofit2.http.POST

/**
 * The token swap alone, on its own client without a rotation reason (NetworkModule): the clients that swap
 * need this call, so it must not need them. The old token goes along explicitly because the swap must also run
 * when it has only just been replaced (data/TokenSwap).
 */
internal interface RotationApi {
    /**
     * A `Call` for direct execution, not `suspend`: rejected requests wait in the interceptor and
     * occupy a dispatcher; the swap must not queue behind them.
     */
    @POST("api/v2/auth/rotate-token")
    fun rotateToken(
        @Header("Authorization") bearer: String,
    ): retrofit2.Call<TokenRotation>
}
