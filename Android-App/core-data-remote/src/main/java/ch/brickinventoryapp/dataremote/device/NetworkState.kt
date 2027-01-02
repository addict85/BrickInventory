package ch.brickinventoryapp.dataremote.device

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import ch.brickinventoryapp.model.outcome.Outcome
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.delay
import javax.inject.Inject
import javax.inject.Singleton

/**
 * What kind of network is the device on? Warming the thumbnails can be
 * allowed per situation, because a pass abroad is a bill. A metered
 * Wi-Fi (hotspot) counts as mobile.
 */
@Singleton
public class NetworkState internal constructor(private val measure: () -> Kind) {
    /** The measurement via the ConnectivityManager; the internal path gives tests a fixed situation. */
    @Inject public constructor(@ApplicationContext context: Context) : this({ measure(context) })

    /**
     * The four situations. They exclude each other — that is the reason for an
     * enumeration instead of three yes/no questions: the caller should not have to
     * decide itself what applies if two of them were true.
     */
    public enum class Kind { NO_NETWORK, WIFI, MOBILE, ROAMING }

    public fun current(): Kind = measure()

    /**
     * When a temporarily failed fetch is tried again: with a growing
     * pause, and without network not at all — then the store shows its state, and
     * waiting in fixed steps would only keep the loading indicator open. A timeout
     * is final too: whoever kept silent for a whole limit would do so again, and the page would turn for minutes.
     */
    @Singleton
    public class RetryPolicy internal constructor(
        private val network: () -> Kind,
        private val attempts: Int,
        private val firstPause: Long,
        private val wait: suspend (Long) -> Unit,
    ) {
        @Inject public constructor(networkState: NetworkState) : this(networkState::current, ATTEMPTS, FIRST_PAUSE_MS, { delay(it) })

        public suspend fun <T> retry(call: suspend () -> Outcome<T>): Outcome<T> {
            var pause = firstPause
            repeat(attempts - 1) {
                val r = call()
                if (r !is Outcome.Failure || !r.transient || r == Outcome.Failure.Timeout || network() == Kind.NO_NETWORK) return r
                wait(pause)
                pause = (pause * 2).coerceAtMost(HIGHEST_PAUSE_MS)
            }
            return call()
        }

        /** The same rule with fewer attempts — where someone waits for the answer and wants to page on. */
        public fun atMost(n: Int): RetryPolicy = RetryPolicy(network, n.coerceIn(1, attempts), firstPause, wait)

        public companion object {
            public const val ATTEMPTS: Int = 5
            public const val FIRST_PAUSE_MS: Long = 1_000L
            public const val HIGHEST_PAUSE_MS: Long = 16_000L

            /** For tests and fetches that should not retry themselves: exactly one attempt. */
            public val ONCE: NetworkState.RetryPolicy = RetryPolicy({ Kind.WIFI }, 1, 0L, {})

            /** For tests: fixed situation, pauses are only recorded. */
            public fun forTest(
                attempts: Int = ATTEMPTS,
                network: () -> Kind = { Kind.WIFI },
                wait: suspend (Long) -> Unit = {}
            ): NetworkState.RetryPolicy = RetryPolicy(network, attempts, FIRST_PAUSE_MS, wait)
        }
    }

    private companion object {
        fun measure(context: Context): Kind {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return Kind.NO_NETWORK
            val network = cm.activeNetwork ?: return Kind.NO_NETWORK
            val capabilities = cm.getNetworkCapabilities(network) ?: return Kind.NO_NETWORK
            if (!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return Kind.NO_NETWORK

            val metered = !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)

            return when {
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ->
                    if (isRoaming(capabilities)) Kind.ROAMING else Kind.MOBILE
                // Ethernet counts like Wi-Fi: fixed, unmetered, and on a
                // tablet in the docking station exactly what „at home" means.
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ->
                    if (metered) Kind.MOBILE else Kind.WIFI
                // Something else (Bluetooth tethering, VPN without a recognizable
                // underlying network): treat cautiously as mobile. For a
                // setting that costs data volume, the default „rather
                // not" is the right direction for the unknown case.
                else -> Kind.MOBILE
            }
        }

        fun isRoaming(capabilities: NetworkCapabilities): Boolean =
            !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING)
    }
}
