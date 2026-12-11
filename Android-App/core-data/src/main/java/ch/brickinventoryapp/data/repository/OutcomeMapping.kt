package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.model.outcome.Outcome

/** Transform the data of a success; state and buffer stay, an error stays the same. */
internal inline fun <T, R> Outcome<T>.mapData(f: (T) -> R): Outcome<R> = when (this) {
    is Outcome.Success -> Outcome.Success(f(data), state, buffered)
    is Outcome.Failure -> this
}

/**
 * A success whose body [success] negates becomes a refusal with the server's sentence;
 * otherwise [f]. That way no caller knows the wire format's `success` field.
 */
internal inline fun <T, R> Outcome<T>.promised(success: (T) -> Boolean, sentence: (T) -> String?, f: (T) -> R): Outcome<R> =
    when (this) {
        is Outcome.Success -> if (success(data)) {
            Outcome.Success(f(data), state, buffered)
        } else {
            Outcome.Failure.Refusal(sentence(data).orEmpty())
        }
        is Outcome.Failure -> this
    }

/** For responses without `error` in the contract: an error comes there as an HTTP error, the refusal stays without a sentence. */
internal inline fun <T, R> Outcome<T>.promised(success: (T) -> Boolean, f: (T) -> R): Outcome<R> =
    promised(success, { null }, f)

/** For actions whose response nobody reads. */
internal fun Outcome<*>.withoutContent(): Outcome<Unit> = mapData { }

/** The usual response of a change: accepted or refused, nothing else to read. */
internal fun Outcome<GenericResponse>.done(): Outcome<Unit> = promised({ it.success }) { }
