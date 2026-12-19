package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.model.address.isLocalAddress
import java.net.InetAddress
import java.net.URLDecoder
import java.net.UnknownHostException

private const val SHARE_PREFIX = "$APP_LINK_SCHEME://share/"

/** 32 random bytes, base64url without padding, as the server issues them. */
private val SHARE_TOKEN = Regex("^[A-Za-z0-9_-]{43}$")

/** The guest page's sealed handoff (base64url of the server's v2 cookie seal); it stands in for the token. */
private val HANDOFF = Regex("^[A-Za-z0-9_-]{40,400}$")

/** SHA-256 of a public key, standard Base64 (the QR code's `fp`). */
private val FINGERPRINT = Regex("^[A-Za-z0-9+/]{43}=$")

private const val LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
private val HOSTNAME = Regex("^$LABEL(?:\\.$LABEL)*$")
private val NUMERIC = Regex("^[0-9.]+$")
private val IPV6 = Regex("^[0-9a-f:.]+$")
private const val HOSTNAME_MAX = 253
private const val PORT_MAX = 65_535
private const val PORT_TEXT_MAX = 6
private const val IPV4_OCTETS = 4
private const val OCTET_MAX = 255

internal fun isShareLink(raw: String): Boolean = raw.regionMatches(0, SHARE_PREFIX, 0, SHARE_PREFIX.length, ignoreCase = true)

/**
 * `brickinventory://share/<host[:port]>?h=<handoff>[&fp=<fp>]`, built by the web app's guest page; `t=<token>` from
 * older pages still opens. Strict, because the host becomes the server the app talks to: no user info, path or
 * fragment, only one of `t`/`h` and `fp`, each once.
 * A host on this device or a private network needs `fp`: any app could otherwise aim the guest at the router or
 * a local service, and the repository counts that root only once it is typed in (ShareRepository.pinPending).
 */
internal fun parseShare(raw: String): AppLink.Share? {
    val rest = raw.substring(SHARE_PREFIX.length)
    if (rest.any { it.isWhitespace() || it.isISOControl() } || '#' in rest || '?' !in rest) return null
    val host = shareHost(rest.substringBefore('?')) ?: return null
    val params = shareParams(rest.substringAfter('?')) ?: return null
    val (token, handoff) = shareSecret(params) ?: return null
    val fp = params["fp"]?.let { encoded ->
        // A literal '+' is a space to URLDecoder: such an fp then fails the check instead of changing silently.
        runCatching { URLDecoder.decode(encoded, "UTF-8") }.getOrNull()?.takeIf { FINGERPRINT.matches(it) } ?: return null
    }
    if (fp == null && isLocalAddress(host)) return null
    return AppLink.Share(host, token, fp, handoff)
}

/** Only `t`, `h` and `fp`, each at most once; null otherwise. */
private fun shareParams(query: String): Map<String, String>? {
    val pairs = query.split('&').map { it.substringBefore('=', "") to it.substringAfter('=', "") }
    val params = pairs.toMap()
    return params.takeIf { it.size == pairs.size && it.keys.all { k -> k == "t" || k == "h" || k == "fp" } }
}

/** The token (`t`) or the guest page's handoff (`h`), exactly one, each in its form; the flag says which. */
private fun shareSecret(params: Map<String, String>): Pair<String, Boolean>? {
    if ("t" in params == "h" in params) return null
    params["h"]?.let { return if (HANDOFF.matches(it)) it to true else null }
    return params["t"]?.takeIf { SHARE_TOKEN.matches(it) }?.let { it to false }
}

/** `name`, `1.2.3.4` or `[::1]`, each with an optional port; lowercased, or null. */
private fun shareHost(authority: String): String? {
    val lower = authority.lowercase()
    val (name, port) = if (lower.startsWith("[")) {
        val end = lower.indexOf(']').takeIf { it > 0 } ?: return null
        lower.substring(0, end + 1) to lower.substring(end + 1)
    } else {
        lower.substringBefore(':') to lower.substring(lower.substringBefore(':').length)
    }
    if (port.isNotEmpty() && !validPort(port)) return null
    val valid = when {
        name.startsWith("[") -> ipv6(name.removeSurrounding("[", "]"))
        NUMERIC.matches(name) -> ipv4(name)
        else -> name.length <= HOSTNAME_MAX && HOSTNAME.matches(name)
    }
    return if (valid) name + port else null
}

private fun validPort(port: String): Boolean {
    val digits = port.drop(1)
    return port.startsWith(":") && port.length <= PORT_TEXT_MAX && digits.all(Char::isDigit) && digits.toIntOrNull() in 1..PORT_MAX
}

private fun ipv4(name: String): Boolean {
    val parts = name.split('.')
    // No leading zeros: OkHttp would read `010.0.0.1` as a name, and a resolver may read it as octal.
    return parts.size == IPV4_OCTETS && parts.all { it.length in 1..3 && (it.length == 1 || it[0] != '0') && it.toInt() <= OCTET_MAX }
}

/** Only hex digits, colons and dots reach InetAddress, so it parses a literal and never asks a DNS server. */
private fun ipv6(literal: String): Boolean = ':' in literal && IPV6.matches(literal) &&
    try {
        InetAddress.getByName(literal) is java.net.Inet6Address
    } catch (_: UnknownHostException) {
        false
    }
