package ch.brickinventoryapp.dataremote.client

import ch.brickinventoryapp.contract.ServerProofRequest
import ch.brickinventoryapp.dataremote.api.ServerProofApi
import ch.brickinventoryapp.dataremote.device.TokenMirror
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.ServerAnswer
import ch.brickinventoryapp.security.ServerConfirmation
import ch.brickinventoryapp.security.ServerProof
import ch.brickinventoryapp.security.pinKey
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import okhttp3.ConnectionPool
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import retrofit2.Retrofit
import java.io.IOException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509ExtendedTrustManager

/**
 * Asks the own server for its proof ([ServerProof]) over a connection of its own: nobody has confirmed that server
 * yet, so nothing but this one request may use it, and none of the guard's headers go along. Every failure is
 * [ServerAnswer.Unproven], so an older server or no answer leaves the dialog as it was.
 */
internal class ServerProofClient(
    private val prefs: TokenMirror,
    private val json: Json,
    private val timeoutMillis: Long = PROOF_MILLIS,
    private val now: () -> Long = Clock.System::now,
) : ServerConfirmation {
    private val access = DevicesAccess(prefs)

    private class Answered(val question: CertificateUnresolved, val id: String, val at: Long, val answer: ServerAnswer)

    /** The last answer that was no proof: the next requests ask the human's dialog, not the server again. */
    @Volatile private var last: Answered? = null

    override fun ask(question: CertificateUnresolved, trust: X509ExtendedTrustManager): ServerAnswer {
        val token = try { access.token() } catch (_: IOException) { return ServerAnswer.Later }
        val server = access.serverUrl()
        // During a pairing the target is a new server; the token belongs to the old one, even at the same address.
        val own = prefs.pairingTargetState.value == null && pinKey(server) == question.key &&
            access.tokenOrigin() == NetworkPolicy.origin(server)
        if (token.isBlank() || !own) return ServerAnswer.Unproven
        val proof = ServerProof(token)
        // A clock set back does not stretch the pause.
        last?.takeIf { it.id == proof.id && it.question.sameAs(question) && now() - it.at in 0 until PAUSE_MILLIS }
            ?.let { return it.answer }
        val answer = request(server, proof, trust, question)
        last = if (answer == ServerAnswer.Proven) null else Answered(question, proof.id, now(), answer)
        return answer
    }

    private fun request(
        server: String,
        proof: ServerProof,
        trust: X509ExtendedTrustManager,
        question: CertificateUnresolved,
    ): ServerAnswer {
        val client = proofClient(trust, timeoutMillis)
        return try {
            val answer = Retrofit.Builder()
                .baseUrl(server.trim().trimEnd('/') + "/")
                .client(client)
                .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
                .build()
                .create(ServerProofApi::class.java)
                .serverProof(ServerProofRequest(proof.id, proof.nonce))
                .execute()
                .takeIf { it.isSuccessful }?.body()
            if (answer == null) ServerAnswer.Unproven else proof.judge(question, answer.spki, answer.proof)
        } catch (e: IOException) {
            unproven(e)
        } catch (e: SerializationException) {
            unproven(e)
        } finally {
            client.connectionPool.evictAll()
        }
    }

    private fun unproven(e: Exception): ServerAnswer {
        AppLog.warning("Trust", "No proof from the server", e)
        return ServerAnswer.Unproven
    }

    private companion object {
        /** As long as a failed answer stands; the server lets an address ask 120 times an hour. */
        const val PAUSE_MILLIS = 60_000L
    }
}

/** Within the ten seconds a server waits for the handshake that is on hold meanwhile. */
private const val PROOF_MILLIS = 6000L
private const val MAX_ANSWER_BYTES = 4096L

/** No redirect, no second try, no shared connection, and an answer no longer than a proof can be. */
private fun proofClient(trust: X509ExtendedTrustManager, timeoutMillis: Long): OkHttpClient = OkHttpClient.Builder()
    .sslSocketFactory(SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }.socketFactory, trust)
    .connectionSpecs(serverConnectionSpecs(development = false))
    .protocols(listOf(Protocol.HTTP_1_1))
    .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .callTimeout(timeoutMillis, TimeUnit.MILLISECONDS)
    .addInterceptor(ShortAnswer)
    .build()

private object ShortAnswer : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val response = chain.proceed(chain.request())
        if (!response.body.source().request(MAX_ANSWER_BYTES + 1)) return response
        response.close()
        throw IOException("The answer is no proof")
    }
}
