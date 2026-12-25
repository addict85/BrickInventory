package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.announcedLeafKey
import ch.brickinventoryapp.model.trust.sheetPinKey
import okhttp3.Interceptor
import okhttp3.Response
import java.security.cert.X509Certificate
import java.util.Base64

/** Response header with the SPKI fingerprints of the server's next certificate (Web-App, `TLS_NEXT_SPKI`). */
public const val NEXT_SPKI_HEADER: String = "X-Tls-Next-Spki"

private const val MAX_ANNOUNCED = 4
private const val SPKI_BYTES = 32

/** The announced leaf keys for [key]; empty without an announcement. */
internal fun announcedLeavesOf(pins: PinStore, key: String): Set<String> =
    pins.pin(announcedLeafKey(key))?.split(',')?.filter { it.isNotEmpty() }?.toSet().orEmpty()

/**
 * Remembers [header] as the next leaf keys of [key], but only when this connection showed exactly the pinned leaf:
 * then the announcement is signed by the old key, and a later certificate from the same CA cannot forge it.
 * Returns whether something was stored.
 */
internal fun adoptAnnouncement(pins: PinStore, key: String, connectionLeaf: String?, header: String?): Boolean {
    if (header == null || connectionLeaf == null) return false
    if (pins.pin(sheetPinKey(key)) != connectionLeaf) return false
    val values = header.split(',').map { it.trim() }.filter { it.isNotEmpty() }
    if (values.isEmpty() || values.size > MAX_ANNOUNCED || !values.all(::isSpki)) return false
    val joined = values.joinToString(",")
    if (pins.pin(announcedLeafKey(key)) != joined) pins.rememberPin(announcedLeafKey(key), joined)
    return true
}

private fun isSpki(value: String): Boolean =
    runCatching { Base64.getDecoder().decode(value).size == SPKI_BYTES }.getOrDefault(false)

/**
 * Network interceptor on the own server's clients: reads [NEXT_SPKI_HEADER] from answers that came over a
 * connection with the pinned leaf. Without it, every renewal with a new key (certbot's default) would ask again.
 */
public class NextLeafAnnouncement(
    private val pins: PinStore,
    /** [pinKey] of the configured server, or null. */
    private val ownServer: () -> String?,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val response = chain.proceed(chain.request())
        val header = response.header(NEXT_SPKI_HEADER) ?: return response
        val url = chain.request().url
        val key = "${url.host.lowercase()}:${url.port}"
        if (!url.isHttps || key != ownServer()) return response
        val leaf = chain.connection()?.handshake()?.peerCertificates?.firstOrNull() as? X509Certificate
        adoptAnnouncement(pins, key, leaf?.let(::spkiFingerprint), header)
        return response
    }
}
