package ch.brickinventoryapp.network.util

import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.model.trust.RequestSigner
import ch.brickinventoryapp.network.di.proceedSigned
import okhttp3.HttpUrl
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
 * The origin the signed-in account's server names itself by (`token_info.request_proof_origin` of /auth/me). Only an
 * app that reaches it under exactly this address can sign it (version 3); a LAN address or a second name is just as
 * right and stays on version 2. In memory only: the next start asks again before it matters.
 */
public class ProofOrigin {
    @Volatile private var origin: String? = null

    /** What the server says now; empty or null: it names none. */
    public fun announced(origin: String?) {
        this.origin = origin?.ifBlank { null }
    }

    /** The origin to sign for a request to [url], or null. */
    internal fun matching(url: HttpUrl): String? = origin?.takeIf { it == originOf(url) }

    /** The server refused a proof with [refused]: version 2 until it names its origin again. */
    internal fun refused(refused: String) {
        if (origin == refused) origin = null
    }

    /** As the server writes it (WHATWG URL): the port only where it is not the scheme's own. */
    private fun originOf(url: HttpUrl): String {
        val host = if (':' in url.host) "[${url.host}]" else url.host
        val port = if (url.port == HttpUrl.defaultPort(url.scheme)) "" else ":${url.port}"
        return "${url.scheme}://$host$port"
    }
}

/**
 * The proof of Web-App/src/devices/requestProof.ts: method, path with query, time, nonce, digest of the exact
 * body bytes and of the token, signed with the request key. The path is the one the server sees, below the
 * base path a reverse proxy strips. Version 2 signs the Content-Type too, so the same bytes cannot be re-labelled,
 * version 3 the server's origin as well ([ProofOrigin]), so a proof made for one address holds at no other.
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

    /**
     * [request] with the proof, or unchanged without token or key. A share's guest session signs like a token.
     * [origin]: the server's own name for the address this goes to, signed under version 3; null signs version 2.
     */
    fun signed(request: Request, basePath: String, signer: RequestSigner, clock: ServerClock, origin: String? = null): Request {
        val auth = request.header("Authorization") ?: return request
        val token = (if (auth.startsWith(SHARE)) auth.removePrefix(SHARE) else auth.removePrefix("Bearer "))
            .takeIf { it.isNotBlank() } ?: return request
        val ts = clock.nowSeconds()
        val nonce = URL.encodeToString(ByteArray(NONCE_BYTES).also(random::nextBytes))
        val body = URL.encodeToString(digest(request.body))
        val version = if (origin != null) ORIGIN_VERSION else VERSION
        val lines = listOfNotNull(
            "BrickInventory-Request/$version",
            request.method,
            target(request, basePath),
            ts,
            nonce,
            body,
            hex(sha256(token.toByteArray())),
            contentType(request),
            origin,
        )
        val signature = signer.sign(lines.joinToString("\n").toByteArray(Charsets.UTF_8)) ?: return request
        val proof = "v=$version;ts=$ts;nonce=$nonce;body=$body;sig=${Base64.getEncoder().encodeToString(signature)}"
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
    private const val ORIGIN_VERSION = 3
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
