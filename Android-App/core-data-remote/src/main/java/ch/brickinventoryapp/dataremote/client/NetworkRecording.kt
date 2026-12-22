package ch.brickinventoryapp.dataremote.client

import ch.brickinventoryapp.resources.log.AppLog
import okhttp3.logging.HttpLoggingInterceptor

/**
 * The network log of the debug build: only request and status line, never bodies (passwords, voucher PINs)
 * and never a query string (search terms, a token in a stream address). The headers with token or session are
 * additionally redacted in case someone raises the level while searching.
 */
internal fun networkRecording(
    writer: HttpLoggingInterceptor.Logger = HttpLoggingInterceptor.Logger { AppLog.note("OkHttp", it) },
): HttpLoggingInterceptor = HttpLoggingInterceptor { writer.log(withoutQuery(it)) }.apply {
    level = HttpLoggingInterceptor.Level.BASIC
    redactHeader("Authorization")
    redactHeader("X-Request-Proof")
    redactHeader("Cookie")
    redactHeader("Set-Cookie")
}

private val QUERY = Regex("""\?[^\s#]*""")

/** Every address in a log line keeps its path; what follows `?` becomes `?…`. */
internal fun withoutQuery(line: String): String = QUERY.replace(line, "?…")
