package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataremote.api.ShareApi
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.words.GermanPartNames
import ch.brickinventoryapp.network.data.api.ErrorBody
import kotlinx.serialization.SerializationException
import retrofit2.Response
import java.io.IOException
import java.net.SocketTimeoutException
import java.security.cert.CertificateException
import java.util.Collections
import java.util.IdentityHashMap
import javax.net.ssl.SSLPeerUnverifiedException

/** The plumbing every reader of a share shares: find the share's record and client, then ask its server. */
internal interface ShareReads {
    /** One guest call against the share's server: [block] names the route, its answer is sorted into the cases. */
    suspend fun <T> read(id: String, block: suspend ShareCalls.(auth: String) -> ShareResult<T>): ShareResult<T>
}

/** The routes of one share's server; [ask] sorts an answer into the cases the guest screens handle. */
internal class ShareCalls(private val api: ShareApi, private val fingerprint: String?) {
    suspend fun <W> ask(block: suspend ShareApi.() -> Response<W>): ShareResult<W> = call(fingerprint) { api.block() }
}

/** One call, its answer sorted into the cases the guest screens handle. */
@Suppress("TooGenericExceptionCaught") // Retrofit and the converter throw anything; each becomes a case, cancellation stays.
internal suspend fun <W> call(fingerprint: String?, block: suspend () -> Response<W>): ShareResult<W> = try {
    val r = block()
    if (r.isSuccessful) {
        r.body()?.let { ShareResult.Ok(it) } ?: ShareResult.Failure(Outcome.Failure.EmptyResponse())
    } else {
        refusal(r.code(), ErrorBody.read(r.errorBody()?.string()))
    }
} catch (_: SocketTimeoutException) {
    ShareResult.Failure(Outcome.Failure.Timeout)
} catch (e: IOException) {
    if (e.causes().any { it is CertificateException || it is SSLPeerUnverifiedException }) {
        ShareResult.CertificateRejected(pinned = fingerprint != null)
    } else {
        ShareResult.Failure(Outcome.Failure.Network(e.message))
    }
} catch (e: SerializationException) {
    ShareResult.Failure(Outcome.Failure.Unknown(e.message))
}

internal fun refusal(status: Int, body: ErrorBody): ShareResult<Nothing> = when {
    status == HTTP_GONE -> ShareResult.Ended(expired = body.errorCode == ErrorCode.SHARE_EXPIRED)
    status == HTTP_UNAUTHORIZED -> ShareResult.SessionInvalid
    body.errorCode == ErrorCode.SHARE_VIEW_NOT_ALLOWED -> ShareResult.ViewNotAllowed
    body.errorCode == ErrorCode.SHARE_CODE_INVALID -> ShareResult.CodeInvalid
    status == HTTP_TOO_MANY -> ShareResult.TooMany
    else -> ShareResult.Failure(Outcome.Failure.Server(status, body.text.orEmpty(), body.errorCode))
}

/**
 * Causes and suppressed failures: OkHttp tries every address of a host and throws the first failure (e.g. a
 * refused ::1) with the later ones, such as the pin refusal on 127.0.0.1, only suppressed.
 */
private fun Throwable.causes(): Set<Throwable> {
    val seen = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())
    val open = ArrayDeque(listOf(this))
    while (open.isNotEmpty()) {
        val e = open.removeFirst()
        if (seen.add(e)) {
            e.cause?.let(open::add)
            open.addAll(e.suppressed)
        }
    }
    return seen
}

internal inline fun <W, T> ShareResult<W>.then(map: (W) -> T): ShareResult<T> = when (this) {
    is ShareResult.Ok -> ShareResult.Ok(map(value))
    else -> failure()
}

/** A failure carries no value: the same case under the other type. */
internal fun <T> ShareResult<*>.failure(): ShareResult<T> = when (this) {
    is ShareResult.Ok -> error("an answer is no failure")
    is ShareResult.Ended -> this
    is ShareResult.CertificateRejected -> this
    is ShareResult.Failure -> this
    is ShareResult.SessionInvalid -> this
    is ShareResult.ViewNotAllowed -> this
    is ShareResult.CodeInvalid -> this
    is ShareResult.TooMany -> this
}

internal fun String.orNull(): String? = ifBlank { null }

/** The guest sees German part names, the server searches the English ones it stores; null if no word differs. */
internal fun String.inEnglish(): String? = GermanPartNames.searchedInEnglish(this)

/** A guest's single parts carry no entry id; their place in the whole list keeps the owner's row keys apart. */
internal fun rowId(page: Int, index: Int): Int = (page - 1) * PAGE_ROWS + index + 1

/** Rows per page of a guest list. */
internal const val PAGE_ROWS: Int = 60

/** The guest routes' switches (`Q.toggle`): "1" or left out. */
internal fun Boolean.toggle(): String? = if (this) "1" else null

internal const val HTTP_UNAUTHORIZED: Int = 401
private const val HTTP_GONE = 410
private const val HTTP_TOO_MANY = 429
