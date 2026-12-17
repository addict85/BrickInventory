package ch.brickinventoryapp.network.util

import ch.brickinventoryapp.model.time.Clock
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.Date
import java.util.concurrent.atomic.AtomicLong
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okio.Buffer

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

    /** One body, written once: the bytes hashed are the bytes sent, also for a one-shot or multipart body. */
    fun buffered(request: Request): Request {
        val body = request.body ?: return request
        if (body.isDuplex()) throw IOException("A duplex body cannot be signed")
        val bytes = Buffer().also(body::writeTo).readByteArray()
        return request.newBuilder().method(request.method, bytes.toRequestBody(body.contentType())).build()
    }

    /** [request] with the proof, or unchanged without token or key. */
    fun signed(request: Request, basePath: String, signer: RequestSigner, clock: ServerClock): Request {
        val token = request.header("Authorization")?.removePrefix("Bearer ")?.takeIf { it.isNotBlank() } ?: return request
        val ts = clock.nowSeconds()
        val nonce = URL.encodeToString(ByteArray(NONCE_BYTES).also(random::nextBytes))
        val body = URL.encodeToString(sha256(Buffer().also { request.body?.writeTo(it) }.readByteArray()))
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

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    private const val VERSION = 2
    private const val NONCE_BYTES = 18
    private val URL = Base64.getUrlEncoder().withoutPadding()
    private val random = SecureRandom()
}
