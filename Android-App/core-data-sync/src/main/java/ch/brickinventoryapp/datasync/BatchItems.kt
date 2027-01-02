package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.contract.OutboxBatchRequestItemsEntry
import ch.brickinventoryapp.contract.UpdateQuantityRequest
import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.classify
import ch.brickinventoryapp.data.repository.classifyDeletion
import ch.brickinventoryapp.data.repository.figureConflict
import ch.brickinventoryapp.data.repository.ifMatch
import ch.brickinventoryapp.data.repository.partConflict
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl

/**
 * An edit as the request it stands for, sent as an item of the outbox batch or alone. It equals the one the
 * repository made online (method, path, query, body and If-Match; OutboxRequestTest): the server fingerprints it, so a
 * key whose direct attempt reached the server already is replayed, not refused as a different request.
 */
internal fun Editing.batchItem(key: String, json: Json): OutboxBatchRequestItemsEntry = when (val b = this) {
    is Editing.SetQuantity ->
        item(key, "PUT", path("sets", b.setNumber), json.encodeToJsonElement(UpdateQuantityRequest(quantityDelta = b.step)))
    is Editing.SetMissing ->
        item(key, "PUT", path("sets", b.setNumber, "missing-parts"), json.encodeToJsonElement(b.missing.asRequest()))
    is Editing.RecordSet -> item(key, "POST", path("sets"), json.encodeToJsonElement(b.request.asRequest()))
    is Editing.CreateWantedItem -> item(key, "POST", path("wanted"), json.encodeToJsonElement(b.request.asRequest()))
    is Editing.DeleteWantedItem ->
        item(key, "DELETE", path("wanted", b.setNumber, b.condition.identifier, query = "owner_user_id" to b.owner?.toString()))
    is Editing.RecordPart -> item(key, "POST", path("parts"), json.encodeToJsonElement(b.entry.asRequest()))
    is Editing.EditPart -> item(
        key,
        "PUT",
        path("parts", b.partNumber, b.colorId.toString(), query = "owner" to b.owner?.toString()),
        json.encodeToJsonElement(b.change.asRequest()),
        ifMatch(b.base),
    )
    is Editing.DeletePart ->
        item(
            key,
            "DELETE",
            path("parts", b.partNumber, b.colorId.toString(), query = "owner" to b.owner?.toString()),
            ifMatch = ifMatch(b.base)
        )
    is Editing.RecordFigure -> item(key, "POST", path("minifigs"), json.encodeToJsonElement(b.entry.asRequest()))
    is Editing.EditFigure -> item(
        key,
        "PUT",
        path("minifigs", b.figNumber, query = "owner" to b.owner?.toString()),
        json.encodeToJsonElement(b.change.asRequest()),
        ifMatch(b.base),
    )
    is Editing.DeleteFigure ->
        item(key, "DELETE", path("minifigs", b.figNumber, query = "owner" to b.owner?.toString()), ifMatch = ifMatch(b.base))
}

/**
 * The server's answer to one item or single request, by the classify rules of the direct calls: a 404 on deleting counts as arrived, a 409 edit_conflict is held with the server's state, a version moves along.
 */
internal fun Editing.answerOf(status: Int, body: JsonElement?, json: Json): SendOutcome {
    val obj = body as? JsonObject
    // A reverse proxy without a route to the server answers 404 itself, in text or JSON of its own. Taken as the
    // server's verdict it would discard the edit, or count a deletion as done that the server never saw.
    if (status in CLIENT_ERRORS && obj?.isFromServer() != true) return SendOutcome.Later
    conflictOf(status, obj, json)?.let { return it }
    val outcome = outcomeOf(status, obj)
    val sent = when (this) {
        // A set that is gone (or a server without the route) has nothing to keep the list with.
        is Editing.DeleteWantedItem, is Editing.DeletePart, is Editing.DeleteFigure, is Editing.SetMissing -> classifyDeletion(outcome)
        else -> classify(outcome)
    }
    if (sent !is SendOutcome.Accepted || obj == null) return sent
    return when (this) {
        is Editing.RecordSet -> obj.text("set_number")?.takeIf { obj.text("success") == "true" }?.let { sent.copy(createdSet = it) } ?: sent
        is Editing.EditPart, is Editing.EditFigure -> obj.text("version")?.let { sent.copy(version = it) } ?: sent
        else -> sent
    }
}

/** An answer as safeCall turns a response into an outcome: the sentence for display, the code for branching. */
private fun outcomeOf(status: Int, obj: JsonObject?): Outcome<JsonObject> {
    val text = obj?.text("error").orEmpty()
    val code = ErrorCode.from(obj?.text("code"))
    return when {
        status in SUCCESS -> obj?.let { Outcome.Success(it) } ?: Outcome.Failure.EmptyResponse()
        status == HTTP_UNAUTHORIZED -> Outcome.Failure.Rejected(text, code)
        else -> Outcome.Failure.Server(status, text, code)
    }
}

/** A 409 edit_conflict on an edit that carries If-Match: held with the server's state, as withPrecondition does. */
private fun Editing.conflictOf(status: Int, obj: JsonObject?, json: Json): SendOutcome.Conflict? {
    if (status != HTTP_CONFLICT || obj == null || ErrorCode.from(obj.text("code")) != ErrorCode.EDIT_CONFLICT) return null
    return when (this) {
        is Editing.EditPart, is Editing.DeletePart -> SendOutcome.Conflict(json.partConflict(obj.toString()))
        is Editing.EditFigure, is Editing.DeleteFigure -> SendOutcome.Conflict(json.figureConflict(obj.toString()))
        else -> null
    }
}

/** Every refusal of the server names itself: `success`, and from interface 2 on a `code`. */
private fun JsonObject.isFromServer() = text("success") == "false" || text("code") != null

private fun JsonObject.text(name: String): String? = (this[name] as? JsonPrimitive)?.contentOrNull?.ifBlank { null }

private fun item(key: String, method: String, path: String, body: JsonElement? = null, ifMatch: String? = null) =
    OutboxBatchRequestItemsEntry(key = key, method = method, path = path, body = body?.jsonObject, ifMatch = ifMatch)

/** Path and query encoded as an HTTP client encodes them, so they read as the single request's original URL. */
private fun path(vararg segments: String, query: Pair<String, String?>? = null): String {
    val url = HttpUrl.Builder().scheme("https").host("outbox.invalid").addPathSegments("api/v2")
        .apply { segments.forEach { addPathSegment(it) } }
        .apply { query?.second?.let { addQueryParameter(query.first, it) } }
        .build()
    return url.encodedPath + (url.encodedQuery?.let { "?$it" } ?: "")
}

internal val SUCCESS = 200..299
private val CLIENT_ERRORS = 400..499
private const val HTTP_UNAUTHORIZED = 401
private const val HTTP_CONFLICT = 409
