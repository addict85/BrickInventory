package ch.brickinventoryapp.baselineprofile

import android.os.SystemClock
import androidx.benchmark.macro.MacrobenchmarkScope
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI

/**
 * The emulator sometimes runs without its Wi-Fi, and the app then says "Address not found" however often the setup
 * is asked. Switching the Wi-Fi off and on is the way to get it back; if the server stays out of reach, the message
 * names the network instead of the setup.
 */
internal fun MacrobenchmarkScope.reachServer(account: TestAccount) {
    if (reachable(account.server)) return
    repeat(NETWORK_TRIES) {
        device.executeShellCommand("svc wifi disable")
        device.executeShellCommand("svc wifi enable")
        if (awaitServer(account.server)) return
    }
    error("no network to ${account.server}; ${device.executeShellCommand("cmd wifi status").take(NETWORK_TEXT)}")
}

private fun awaitServer(server: String): Boolean {
    repeat(PROBES) {
        if (reachable(server)) return true
        SystemClock.sleep(PROBE_PAUSE_MS)
    }
    return false
}

private fun reachable(server: String): Boolean = try {
    val address = URI(server)
    Socket().use { it.connect(InetSocketAddress(address.host, address.port), PROBE_MS) }
    true
} catch (_: IOException) {
    false
}

private const val NETWORK_TRIES = 2
private const val PROBES = 15
private const val PROBE_PAUSE_MS = 1_000L
private const val PROBE_MS = 3_000
private const val NETWORK_TEXT = 1_000
