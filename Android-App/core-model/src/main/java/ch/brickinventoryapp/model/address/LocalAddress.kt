package ch.brickinventoryapp.model.address

import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException

private val IPV4_LITERAL = Regex("^(?:0|[1-9][0-9]{0,2})(?:\\.(?:0|[1-9][0-9]{0,2})){3}$")
private val IPV6_LITERAL = Regex("^[0-9a-f:.]+$")
private const val OCTET_MAX = 255
private const val ULA_MASK = 0xFE
private const val ULA_PREFIX = 0xFC
private const val IPV4_LENGTH = 4
private const val SHARED_FIRST = 100
private const val SHARED_SECOND = 64
private const val SHARED_MASK = 0xC0

/**
 * Is [host] (`name`, `1.2.3.4` or `[::1]`, each with an optional port, or a bare IPv6 literal) this device or a
 * private network: `localhost`, loopback, link-local, RFC 1918, 100.64.0.0/10 or a unique local IPv6 address? A link from anyone
 * must not aim the app at such a host unnoticed. Names other than `localhost` are not resolved: IPv4 is read by hand and only an IPv6 literal
 * reaches InetAddress, so no DNS query leaves the device.
 */
public fun isLocalAddress(host: String): Boolean {
    val lower = host.lowercase()
    val name = when {
        lower.startsWith("[") -> lower.substringAfter('[').substringBefore(']')
        lower.count { it == ':' } == 1 -> lower.substringBefore(':')
        else -> lower
    }
    if (name == "localhost" || name.endsWith(".localhost")) return true
    val address = ipv4(name) ?: ipv6(name) ?: return false
    return isLocalAddress(address)
}

/** The same test for an address a name resolved to (the guest client's Dns). IPv4-mapped IPv6 counts as its IPv4. */
public fun isLocalAddress(address: InetAddress): Boolean {
    val uniqueLocal = address is Inet6Address && address.address[0].toInt() and ULA_MASK == ULA_PREFIX
    return address.isLoopbackAddress || address.isLinkLocalAddress || address.isSiteLocalAddress ||
        address.isAnyLocalAddress || uniqueLocal || shared(address)
}

/** 100.64.0.0/10 (RFC 6598): behind it are the provider's network and VPNs like Tailscale, never the open internet. */
private fun shared(address: InetAddress): Boolean {
    val octets = address.address
    return octets.size == IPV4_LENGTH && octets[0].toInt() == SHARED_FIRST && octets[1].toInt() and SHARED_MASK == SHARED_SECOND
}

private fun ipv4(name: String): InetAddress? {
    if (!IPV4_LITERAL.matches(name)) return null
    val octets = name.split('.').map(String::toInt)
    if (octets.any { it > OCTET_MAX }) return null
    // 0.0.0.0/8 means "this network": it reaches the device itself on most systems.
    if (octets[0] == 0) return InetAddress.getByAddress(ByteArray(octets.size))
    return InetAddress.getByAddress(ByteArray(octets.size) { octets[it].toByte() })
}

private fun ipv6(name: String): InetAddress? {
    if (':' !in name || !IPV6_LITERAL.matches(name)) return null
    return try {
        InetAddress.getByName(name)
    } catch (_: UnknownHostException) {
        null
    }
}
