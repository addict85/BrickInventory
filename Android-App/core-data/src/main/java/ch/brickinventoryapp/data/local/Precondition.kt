package ch.brickinventoryapp.data.local

import ch.brickinventoryapp.contract.MinifigEditConflict
import ch.brickinventoryapp.contract.PartEditConflict
import ch.brickinventoryapp.data.repository.decodeOrNull
import ch.brickinventoryapp.data.repository.safeCall
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.data.api.ErrorBody
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import retrofit2.Response

/** The entity tag of a version as RFC 9110 writes it; null sends no precondition (last write wins). */
internal fun ifMatch(version: String?): String? = version?.let { "\"$it\"" }

/**
 * Sends a request that carries If-Match. A 409 edit_conflict becomes [SendOutcome.Conflict] with the
 * server's state from its body ([read]); every other answer is classified as before. The body can be read
 * only once, so safeCall gets a copy of it. Also returns the outcome for what the success carries.
 */
internal suspend fun <T> Json.withPrecondition(
    read: Json.(String) -> EntryValues?,
    classifier: (Outcome<T>) -> SendOutcome,
    call: suspend () -> Response<T>,
): Pair<SendOutcome, Outcome<T>> {
    var conflict: String? = null
    val r = safeCall {
        val response = call()
        if (response.code() != HTTP_CONFLICT) return@safeCall response
        val raw = response.errorBody()?.string().orEmpty()
        if (ErrorBody.read(raw).errorCode == ErrorCode.EDIT_CONFLICT) conflict = raw
        Response.error(HTTP_CONFLICT, raw.toResponseBody(JSON))
    }
    val body = conflict
    return (if (body != null) SendOutcome.Conflict(read(body)) else classifier(r)) to r
}

internal fun Json.partConflict(raw: String): EntryValues? = decodeOrNull<PartEditConflict>(this, raw)?.current?.let {
    EntryValues(it.quantity, it.unitPrice.asMoney(), it.condition, version = it.version.ifBlank { null })
}

internal fun Json.figureConflict(raw: String): EntryValues? = decodeOrNull<MinifigEditConflict>(this, raw)?.current?.let {
    EntryValues(it.quantity, it.unitPrice.asMoney(), it.condition, it.blFigNumber, version = it.version.ifBlank { null })
}

private const val HTTP_CONFLICT = 409
private val JSON = "application/json".toMediaType()
