package ch.brickinventoryapp.dataremote.client

import ch.brickinventoryapp.model.trust.SessionBound
import kotlinx.serialization.json.JsonObject
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Tag
import retrofit2.http.Url

/**
 * One outbox item as the single request it names, for a server without the batch route. The address comes with the
 * item, so it is not generated from the contract; that it is one of the contract's, OutboxRequestTest holds by
 * comparing it with the typed calls. The answer stays raw: the outbox judges status and body alike for both ways.
 */
public interface OutboxItemApi {
    @PUT
    public suspend fun put(
        @Url path: String,
        @Body body: JsonObject,
        @Header("Idempotency-Key") key: String,
        @Header("If-Match") ifMatch: String?,
        @Tag session: SessionBound?,
    ): Response<ResponseBody>

    @POST
    public suspend fun post(
        @Url path: String,
        @Body body: JsonObject,
        @Header("Idempotency-Key") key: String,
        @Tag session: SessionBound?,
    ): Response<ResponseBody>

    @DELETE
    public suspend fun delete(
        @Url path: String,
        @Header("Idempotency-Key") key: String,
        @Header("If-Match") ifMatch: String?,
        @Tag session: SessionBound?,
    ): Response<ResponseBody>
}

/** The session that applies now, for requests that must not outlive it. */
public fun interface CurrentSession {
    public fun now(): SessionBound
}
