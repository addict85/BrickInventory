package ch.brickinventoryapp.data.stream

import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.UnknownHostException
import java.util.concurrent.atomic.AtomicBoolean

/** What an SSE stream delivers; everything except [Data] is the last element of the flow. */
public sealed interface SseEvent<out T> {
    public data class Data<T>(val value: T) : SseEvent<T>

    /** The payload could not be read; [technical] belongs in the log, not on the screen. */
    public data class Unreadable(val technical: String?) : SseEvent<Nothing>

    /** The server has closed the stream. */
    public data object Ended : SseEvent<Nothing>

    /**
     * [code] is the HTTP status if there was a response; [body] its first 4 KB, if it was readable.
     * [noConnection]: the request never left the device (host unknown, connection refused or timed out).
     */
    public data class StreamFailed(
        val code: Int?,
        val body: String?,
        val technical: String?,
        val noConnection: Boolean = false,
    ) : SseEvent<Nothing>
}

/**
 * An SSE connection as a cold flow; the connection stands as long as someone collects. [read] converts the
 * payload per event. One that cannot be read ends the stream as [SseEvent.Unreadable] instead of
 * disappearing: the caller would otherwise wait for a completion event that never arrives.
 */
public fun <T> sseStream(
    client: OkHttpClient,
    request: Request,
    read: (String) -> T,
): Flow<SseEvent<T>> = callbackFlow {
    // A server that is switched off or out of reach does not refuse, it keeps silent: that is a timeout like one after
    // sending. Only what was sent tells them apart, and only what never went out may be sent again without asking.
    val sent = AtomicBoolean(false)
    val watched = client.newBuilder().eventListener(object : EventListener() {
        override fun requestHeadersStart(call: Call) = sent.set(true)
    }).build()
    val listener = object : EventSourceListener() {
        override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
            if (data.isBlank()) return
            // Only read errors (SerializationException is an IllegalArgumentException);
            // everything else is an error in the code and should stand out.
            val value = try {
                read(data)
            } catch (e: IllegalArgumentException) {
                trySend(SseEvent.Unreadable(e.message))
                close()
                return
            }
            trySend(SseEvent.Data(value))
        }

        override fun onClosed(eventSource: EventSource) {
            trySend(SseEvent.Ended)
            close()
        }

        override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
            // Read here, the response closes on return. Before the stream opened (error status, JSON instead of
            // events) the body is readable; after it, OkHttp passes the response with its body stripped, and
            // reading that throws IllegalStateException on its dispatcher thread, which ended the app.
            val body = response?.let {
                try { it.peekBody(4096).string() } catch (_: IOException) { null } catch (_: IllegalStateException) { null }
            }
            val neverArrived = t is UnknownHostException || t is ConnectException || (t is InterruptedIOException && !sent.get())
            trySend(SseEvent.StreamFailed(response?.code, body, t?.message, neverArrived))
            close()
        }
    }
    val source = EventSources.createFactory(watched).newEventSource(request, listener)
    awaitClose { source.cancel() }
}
