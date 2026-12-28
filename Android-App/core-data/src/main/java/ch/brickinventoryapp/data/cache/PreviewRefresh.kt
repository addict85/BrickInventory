package ch.brickinventoryapp.data.cache

import ch.brickinventoryapp.model.time.Clock
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dispatcher
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.net.HttpURLConnection
import java.util.concurrent.ConcurrentHashMap

/** Mark on a request that renews a stored thumbnail nobody waits for ([PreviewRefresh]); a tag like [WarmUp]. */
internal object Renewal

/**
 * Renews thumbnails that were just answered from the store, behind the screen. Bounded three times, so that a wall of
 * tiles is no storm: few connections of its own, one request per address with a capped queue (what does not fit is
 * renewed when it is next viewed), and a pause after the first silence, since a server that does not answer one
 * thumbnail will not answer the next fifty either.
 */
internal class PreviewRefresh(private val now: () -> Long = Clock.System::now) {
    /** The image client on [dispatcher]; set once it is built, as its first interceptor already asks this class. */
    lateinit var client: Call.Factory

    /** Its own, not the image client's: its slots stay for images that are missing on the screen. */
    val dispatcher: Dispatcher = Dispatcher().apply {
        maxRequests = CONCURRENT
        maxRequestsPerHost = CONCURRENT
    }

    private val underWay: MutableSet<String> = ConcurrentHashMap.newKeySet()

    @Volatile
    private var pausedUntil = 0L

    fun request(original: Request) {
        val address = original.url.toString()
        val time = now()
        // The second bound lets a pause end even if the clock was set back meanwhile.
        if (time < pausedUntil && pausedUntil - time <= PAUSE_MS) return
        if (underWay.size >= QUEUE || !underWay.add(address)) return
        client.newCall(original.newBuilder().tag(Renewal::class.java, Renewal).build()).enqueue(object : Callback {
            override fun onResponse(call: Call, response: Response) {
                underWay.remove(address)
                // The interceptor has stored it; 504 is the offline fallback's way of saying „no connection“.
                response.use { if (it.code == HttpURLConnection.HTTP_GATEWAY_TIMEOUT) pause() }
            }

            override fun onFailure(call: Call, e: IOException) {
                underWay.remove(address)
                if (!call.isCanceled()) pause()
            }
        })
    }

    private fun pause() {
        pausedUntil = now() + PAUSE_MS
        dispatcher.cancelAll()
    }

    companion object {
        const val CONCURRENT = 2
        const val QUEUE = 60
        const val PAUSE_MS = 60_000L
    }
}
