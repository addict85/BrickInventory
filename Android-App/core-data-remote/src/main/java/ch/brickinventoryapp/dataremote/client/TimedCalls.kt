package ch.brickinventoryapp.dataremote.client

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import retrofit2.Invocation
import retrofit2.http.Multipart
import retrofit2.http.Streaming
import java.time.Duration

/**
 * How long a call to the own server may take as a whole. The client's timeouts count per connection attempt and per
 * read, so a silent server held a page for minutes. Files go without a limit: an export or an upload takes as long as
 * the line needs, and a broken one still ends at the client's own timeouts.
 */
internal class TimedCalls(
    private val files: OkHttpClient,
    readLimit: Duration = Duration.ofSeconds(30),
    /** Longer: the server may look a set up in a catalog before it answers. */
    writeLimit: Duration = Duration.ofSeconds(60),
) : Call.Factory {
    private val reads = files.newBuilder().callTimeout(readLimit).build()
    private val writes = files.newBuilder().callTimeout(writeLimit).build()

    override fun newCall(request: Request): Call = when {
        request.carriesFile() -> files
        request.method == "GET" -> reads
        else -> writes
    }.newCall(request)

    private fun Request.carriesFile(): Boolean = tag(Invocation::class.java)?.method()
        ?.let { it.isAnnotationPresent(Streaming::class.java) || it.isAnnotationPresent(Multipart::class.java) } == true
}
