package ch.brickinventoryapp.dataremote.client

import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.data.api.ErrorBody
import ch.brickinventoryapp.network.util.PlaintextRejected
import retrofit2.Response

/**
 * A Retrofit response as Outcome: server message and code are kept,
 * transport errors are marked as temporary. Beside the Retrofit interfaces, so that everything that sends
 * (repositories, outbox, shares, token swap) reads a response the same way without knowing a repository.
 */
@Suppress("TooGenericExceptionCaught") // The boundary: every error becomes an Outcome here.
public suspend fun <T> safeCall(call: suspend () -> Response<T>): Outcome<T> {
    return try {
        val response = call()
        if (response.isSuccessful) {
            response.body()?.let { Outcome.Success(it) }
                ?: Outcome.Failure.EmptyResponse()
        } else {
            // Sentence and code of the server: the sentence for display, the code for branching.
            // If the sentence is missing, the display formulates it by kind.
            val body = catchUnlessCancelled { ErrorBody.read(response.errorBody()?.string()) }
                .getOrElse { ErrorBody(null, null) }
            val text = body.text ?: ""
            val code = ErrorCode.from(body.code)
            if (response.code() == 401) {
                Outcome.Failure.Rejected(text, code)
            } else {
                Outcome.Failure.Server(response.code(), text, code)
            }
        }
    } catch (e: kotlinx.coroutines.CancellationException) {
        // Cancelled coroutines (e.g. search debounce replaces request) must
        // not land in the state as "network error" — pass the cancellation on.
        throw e
    } catch (_: java.net.UnknownHostException) {
        // Network is temporary by its very kind; the retry does not have to guess it
        // from the error message.
        Outcome.Failure.Network()
    } catch (_: java.net.ConnectException) {
        Outcome.Failure.Network()
    } catch (_: java.io.InterruptedIOException) {
        // A socket's timeout and the call's own limit (TimedCalls).
        Outcome.Failure.Timeout
    } catch (_: PlaintextRejected) {
        // Not temporary: a second attempt would go to http just the same.
        Outcome.Failure.Plaintext
    } catch (e: java.io.IOException) {
        // Every other IOException is a transport problem and retryable, no matter
        // which subtype OkHttp chooses. Errors when evaluating the response are
        // no IOException and pass below as Unknown.
        Outcome.Failure.Network(technical = e.message)
    } catch (e: Exception) {
        // e.message here is throughout English library text ("Socket
        // closed", "unexpected end of stream") — no sentence to a human,
        // hence only in the technical field for the log.
        Outcome.Failure.Unknown(technical = e.message)
    }
}
