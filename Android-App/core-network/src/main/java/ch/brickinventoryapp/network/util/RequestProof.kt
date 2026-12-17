package ch.brickinventoryapp.network.util

import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.network.di.proceedSigned
import okhttp3.Interceptor
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.Buffer
import okio.HashingSink
import okio.blackholeSink
import okio.buffer
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.Date
import java.util.concurrent.atomic.AtomicLong

/**
 * The device's request key (core-security, Keystore). Null while there is none: the request then goes out
 * unsigned, which the server accepts only for an access that never registered a key.
 */
public fun interface RequestSigner {
    public fun sign(message: ByteArray): ByteArray?
}

/** The server's clock as its Date header shows it: a proof must lie within two minutes of it, the device's may not. */
public class ServerClock(private val local: () -> Long = Clock.System::now) {
    private val offset = AtomicLong(0)

    public fun nowSeconds(): Long = (local() + offset.get()) / MILLIS

    public fun observe(serverDate: Date?) {
        if (serverDate != null) offset.set(serverDate.time - local())
    }

    private companion object {
        const val MILLIS = 1000
    }
}

/**
 * The proof of Web-App/src/devices/requestProof.ts: method, path with query, time, nonce, digest of the exact
 * body bytes and of the token, signed with the request key. The path is the one the server sees, below the
 * base path a reverse proxy strips. Version 2 signs the Content-Type too, so the same bytes cannot be re-labelled.
 */
internal object RequestProof {
    const val HEADER: String = "X-Request-Proof"

    /**
     * A one-shot body is read into memory once, so the bytes hashed are the bytes sent. A body that can be
     * written again (bytes, a file, multipart of these) stays as it is: [signed] hashes it while writing it
     * into a digest, and OkHttp writes the same bytes once more to the network.
     */
    fun buffered(request: Request): Request {
        val body = request.body ?: return request
        if (body.isDuplex()) throw IOException("A duplex body cannot be signed")
        if (!body.isOneShot()) return request
        val bytes = Buffer().also(body::writeTo).readByteArray()
        return request.newBuilder().method(request.method, bytes.toRequestBody(body.contentType())).build()
    }

    /** [request] with the proof, or unchanged without token or key. A share's guest session signs like a token. */
    fun signed(request: Request, basePath: String, signer: RequestSigner, clock: ServerClock): Request {
        val auth = request.header("Authorization") ?: return request
        val token = (if (auth.startsWith(SHARE)) auth.removePrefix(SHARE) else auth.removePrefix("Bearer "))
            .takeIf { it.isNotBlank() } ?: return request
        val ts = clock.nowSeconds()
        val nonce = URL.encodeToString(ByteArray(NONCE_BYTES).also(random::nextBytes))
        val body = URL.encodeToString(digest(request.body))
        val lines = listOf(
            "BrickInventory-Request/$VERSION",
            request.method,
            target(request, basePath),
            ts,
            nonce,
            body,
            hex(sha256(token.toByteArray())),
            contentType(request),
        )
        val signature = signer.sign(lines.joinToString("\n").toByteArray(Charsets.UTF_8)) ?: return request
        val proof = "v=$VERSION;ts=$ts;nonce=$nonce;body=$body;sig=${Base64.getEncoder().encodeToString(signature)}"
        return request.newBuilder().header(HEADER, proof).build()
    }

    /** As OkHttp sends the header: from the body, trimmed and lower-cased like the server reads it; "" without one. */
    private fun contentType(request: Request): String =
        (request.body?.contentType()?.toString() ?: request.header("Content-Type")).orEmpty().trim().lowercase()

    /** As on the request line, without the base path the proxy in front of the server removes. */
    internal fun target(request: Request, basePath: String): String {
        val path = request.url.encodedPath
        val below = if (basePath.isNotEmpty() && path.startsWith("$basePath/")) path.removePrefix(basePath) else path
        return below + (request.url.encodedQuery?.let { "?$it" } ?: "")
    }

    private fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

    /** SHA-256 of the body as it is written, without holding its bytes. */
    private fun digest(body: RequestBody?): ByteArray {
        val hashing = HashingSink.sha256(blackholeSink())
        hashing.buffer().use { sink -> body?.writeTo(sink) }
        return hashing.hash.toByteArray()
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    const val SHARE: String = "Share "
    private const val VERSION = 2
    private const val NONCE_BYTES = 18
    private val URL = Base64.getUrlEncoder().withoutPadding()
    private val random = SecureRandom()
}

/**
 * Signs a share's guest requests (`Authorization: Share …`) with the key [signerFor] names for the guest token, as
 * ServerGuard signs the account's; a token without a key (a share confirmed by an older app) goes out unsigned.
 * A share server has no base path: the link names only the host.
 */
public class GuestProof(
    private val signerFor: (token: String) -> RequestSigner?,
    private val clock: ServerClock = ServerClock(),
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val token = request.header("Authorization")?.takeIf { it.startsWith(RequestProof.SHARE) }?.removePrefix(RequestProof.SHARE)
        val signer = token?.let(signerFor) ?: return chain.proceed(request)
        return proceedSigned(chain, RequestProof.buffered(request), "", signer, clock)
    }
}
