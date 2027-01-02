package ch.brickinventoryapp.datacollection.stream

import ch.brickinventoryapp.contract.AddSetRequest
import ch.brickinventoryapp.contract.AddSetResponse
import ch.brickinventoryapp.data.di.SseClient
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.stream.SseEvent
import ch.brickinventoryapp.data.stream.sseStream
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.model.api.ApiAddresses
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetRecorded
import ch.brickinventoryapp.network.di.PLACEHOLDER_BASE
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.transformWhile
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Create a set — with progress, like the web app via /api/v2/sets/add-stream
 * (fetch master data, load image, done), so that with a large set one sees
 * what happens. Via [sseStream] like CSV import and PDF job: one reader for all streams.
 */
@Singleton
internal class SetCreateSseClient @Inject constructor(
    @SseClient client: OkHttpClient,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
    private val json: Json,
) : SetCreator {
    /** The server sends a sign of life every 20 s: longer silence means it is gone, and the check display must close. */
    private val client = client.newBuilder().readTimeout(SILENCE_S, TimeUnit.SECONDS).build()

    /**
     * Cold flow: the request only goes out on collecting. Cancelling the collection
     * closes the connection, the creation on the server keeps running — hence there is
     * no cancel button. The last step is always Done, Failure or NoConnection.
     */
    override fun create(request: EntryRequest): Flow<SetCreateStep> {
        // Address and token are set by the client's guard, as for every fetch.
        val httpRequest = Request.Builder()
            .url("${PLACEHOLDER_BASE}${ApiAddresses.SET_ADD_STREAM}")
            .header("Accept", "text/event-stream")
            .post(createBody(request))
            .build()
        return sseStream(client, httpRequest) { json.parseToJsonElement(it).jsonObject }.transformWhile { e ->
            val step = when (e) {
                is SseEvent.Data -> step(e.value)
                // An unreadable event could be the „done“; an end without it leaves open
                // whether the set was created. Both are an abort, not a sentence of the server.
                is SseEvent.Unreadable, SseEvent.Ended -> SetCreateStep.Failure("")
                is SseEvent.StreamFailed -> withoutStream(e)
            }
            if (step != null) emit(step)
            !step.isLast()
        }.flowOn(io)
    }

    private fun SetCreateStep?.isLast() =
        this is SetCreateStep.Done || this is SetCreateStep.Failure || this == SetCreateStep.NoConnection

    /** The body of the ordinary call, but without what nobody filled in: the stream's route tells „no price“ from a null. */
    private fun createBody(request: EntryRequest): RequestBody {
        val named = request.copy(storageLocation = request.storageLocation?.ifBlank { null })
        val whole = json.encodeToJsonElement(AddSetRequest.serializer(), named.asRequest()).jsonObject
        return JsonObject(whole.filterValues { it != JsonNull }).toString().toRequestBody("application/json; charset=utf-8".toMediaType())
    }

    /**
     * An event of the stream; null for unknown ones. The same step names as in the
     * web app (`public/js/collection.js`): a protocol between two programs.
     */
    private fun step(obj: JsonObject): SetCreateStep? = when (obj["step"]?.jsonPrimitive?.content) {
        "meta" -> SetCreateStep.MasterData(obj["set"]?.jsonPrimitive?.content)
        "image" -> SetCreateStep.Image
        "done_meta" -> SetCreateStep.FastDone
        "done" -> done(obj.toString())
        "error" -> SetCreateStep.Failure(obj["error"]?.jsonPrimitive?.content.orEmpty())
        else -> null
    }

    /**
     * Without an event stream: the request never arrived, the server refused, or it answered
     * in the JSON form (the set was already in view). Only „never arrived“ may be
     * retried via the outbox; an abort in the middle of the stream could create twice.
     */
    private fun withoutStream(e: SseEvent.StreamFailed): SetCreateStep {
        val code = e.code
        val body = e.body
        return when {
            code == null -> if (e.noConnection) SetCreateStep.NoConnection else SetCreateStep.Failure("")
            code in HTTP_SUCCESS && body != null -> done(body)
            else -> SetCreateStep.Failure(errorTextFrom(body))
        }
    }

    private fun done(text: String): SetCreateStep = try {
        val r = json.decodeFromString(AddSetResponse.serializer(), text)
        if (r.success) SetCreateStep.Done(r.asRecorded()) else SetCreateStep.Failure(errorTextFrom(text))
    } catch (_: IllegalArgumentException) {
        // A refusal carries only success and the sentence, not the fields of a created set.
        SetCreateStep.Failure(errorTextFrom(text))
    }

    /** Get the sentence the server sent from an error response. */
    private fun errorTextFrom(bodyBytes: String?): String =
        try {
            json.parseToJsonElement(bodyBytes.orEmpty()).jsonObject["error"]?.jsonPrimitive?.content.orEmpty()
        } catch (_: IllegalArgumentException) { "" }

    private companion object {
        val HTTP_SUCCESS = 200..299
        const val SILENCE_S = 90L
    }
}

/** The response to a created set as a domain value; „buffered“ is neither created nor present. */
internal fun AddSetResponse.asRecorded() = SetRecorded(
    number = setNumber,
    name = name,
    created = action == "added",
    present = action == "exists",
    catalogPending = catalogPending,
    supplementPending = supplement == "pending",
)
