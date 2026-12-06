package ch.brickinventoryapp.data.local

import ch.brickinventoryapp.contract.MinifigEditConflict
import ch.brickinventoryapp.contract.PartEditConflict
import ch.brickinventoryapp.data.repository.decodeOrNull
import ch.brickinventoryapp.data.repository.safeCall
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.data.api.ErrorBody
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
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

/**
 * The direct attempt of an edit that carries If-Match, settled as the outbox settles it: a 409 edit_conflict
 * is held with the server's state, so the same choice appears behind the bar, and [reload] brings that
 * state into the list. The refusal still goes back, so the screen reports no save.
 */
internal suspend fun <T> OfflineStore.directWithPrecondition(
    editing: Editing,
    read: Json.(String) -> EntryValues?,
    reload: suspend () -> Outcome<Unit>,
    call: suspend () -> Response<T>,
): Outcome<T> {
    val (sent, r) = BrickJson.withPrecondition(read, ::classify, call)
    if (sent is SendOutcome.Conflict && held.holdConflict(editing, sent.server)) reload()
    return r
}

internal fun Json.partConflict(raw: String): EntryValues? = decodeOrNull<PartEditConflict>(this, raw)?.current?.let {
    EntryValues(it.quantity, it.unitPrice.asMoney(), it.condition, version = it.version.ifBlank { null })
}

internal fun Json.figureConflict(raw: String): EntryValues? = decodeOrNull<MinifigEditConflict>(this, raw)?.current?.let {
    EntryValues(it.quantity, it.unitPrice.asMoney(), it.condition, it.blFigNumber, version = it.version.ifBlank { null })
}

private const val HTTP_CONFLICT = 409
private val JSON = "application/json".toMediaType()
