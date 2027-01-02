package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.contract.OutboxBatchRequest
import ch.brickinventoryapp.contract.OutboxBatchRequestItemsEntry
import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.api.adoptGalleryRow
import ch.brickinventoryapp.dataremote.api.galleryRow
import ch.brickinventoryapp.dataremote.client.CurrentSession
import ch.brickinventoryapp.dataremote.client.OutboxItemApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.trust.SessionBound
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.changeOne
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import okhttp3.ResponseBody
import retrofit2.Response
import javax.inject.Inject

/**
 * Sends an edit as the request that would have gone online, including its key: several in one batch, or one alone
 * where the server has no batch route. Both take the request from [batchItem] and the verdict from [answerOf].
 */
internal class ServerSender private constructor(
    private val sets: SetsApi,
    private val single: OutboxItemApi,
    private val store: OfflineStore,
    private val json: Json,
    private val current: CurrentSession,
    private val session: SessionBound?,
) : EditingSender {
    @Inject constructor(sets: SetsApi, single: OutboxItemApi, store: OfflineStore, json: Json, current: CurrentSession) :
        this(sets, single, store, json, current, null)

    override fun forThisSession(): EditingSender = ServerSender(sets, single, store, json, current, current.now())

    /**
     * A set added offline has only its number and quantity locally; the full gallery reload after
     * the send takes seconds. Its server row carries name and image at once.
     */
    override suspend fun adopt(set: CreatedSet, area: String) {
        val row = sets.galleryRow(set.created, session)
        // Without the server's row the local assumption stays; then the next refresh fetches the list whole.
        if (row == null) store.tags.forget(StockKind.SETS, area) else store.adoptGalleryRow(row, area, replaces = set.requested)
    }

    override suspend fun sendBatch(items: List<Pair<Editing, String>>): List<SendOutcome>? {
        val request = OutboxBatchRequest(items = items.map { (e, key) -> e.batchItem(key, json) })
        return when (val r = safeCall { sets.postOutboxBatch(request, session) }) {
            is Outcome.Success -> {
                val byKey = r.data.results.associateBy { it.key }
                items.map { (e, key) -> byKey[key]?.let { e.answerOf(it.status, it.body, json) } ?: SendOutcome.Later }
            }
            // An older server without the route: the items go one by one. It says so in its own sentence; a 404 without
            // one is the proxy's, and sending the items alone would only ask it once per item.
            is Outcome.Failure.Server ->
                if (r.status == HTTP_NOT_FOUND && r.message.isNotBlank()) null else List(items.size) { SendOutcome.Later }
            // No verdict on any item: a refused or lost batch must not discard edits the server never judged.
            is Outcome.Failure -> List(items.size) { SendOutcome.Later }
        }
    }

    override suspend fun adoptAccepted(b: Editing, accepted: SendOutcome.Accepted, area: String): Boolean = when (b) {
        // The set's server row carries the quantity's effect on value and totals.
        is Editing.SetQuantity -> sets.galleryRow(b.setNumber, session)?.let {
            store.adoptGalleryRow(it, area)
            true
        } ?: false
        // adoptCreated() swaps the tile for the server's row.
        is Editing.RecordSet -> accepted.createdSet != null
        // A row still on the edit's version shows the edit; only the new version is missing, and the next edit sends it as
        // If-Match. Any other row came from the server since and may lack the edits behind this one.
        is Editing.EditPart -> accepted.version?.let { v ->
            store.changeOne(Slots.MANUAL_PARTS, area, Slots.manualPartPrefix(b.partNumber, b.colorId), b::matches) { row ->
                row.copy(version = v).takeIf { row.version == b.base }
            }
        } ?: false
        is Editing.EditFigure -> accepted.version?.let { v ->
            store.changeOne(Slots.MANUAL_FIGURES, area, Slots.manualFigurePrefix(b.figNumber), b::matches) { row ->
                row.copy(version = v).takeIf { row.version == b.base }
            }
        } ?: false
        // In no list; the set detail asks for its count.
        is Editing.SetMissing -> true
        // Gone locally as on the server.
        is Editing.DeletePart, is Editing.DeleteFigure, is Editing.DeleteWantedItem -> true
        // A new entry: name, image and prices only the server knows.
        is Editing.RecordPart, is Editing.RecordFigure, is Editing.CreateWantedItem -> false
    }

    override suspend fun send(b: Editing, key: String): SendOutcome {
        // Every status is an answer here; what throws (network, a session that ended) is none, so the edit stays.
        val r = safeCall { Response.success(request(b.batchItem(key, json)).answer()) }
        val (status, text) = (r as? Outcome.Success)?.data ?: return SendOutcome.Later
        val body = catchUnlessCancelled { json.parseToJsonElement(text) }.getOrNull() as? JsonObject
        // A 2xx page that is not ours (a hotspot's sign-in) must not count as arrived; one without a body has.
        if (status in SUCCESS && body == null && text.isNotBlank()) return SendOutcome.Later
        return b.answerOf(status, body, json)
    }

    private suspend fun request(item: OutboxBatchRequestItemsEntry): Response<ResponseBody> {
        val body = item.body ?: JsonObject(emptyMap())
        return when (item.method) {
            "PUT" -> single.put(item.path, body, item.key, item.ifMatch, session)
            "POST" -> single.post(item.path, body, item.key, session)
            "DELETE" -> single.delete(item.path, item.key, item.ifMatch, session)
            else -> error("no outbox request with ${item.method}")
        }
    }

    private fun Response<ResponseBody>.answer(): Pair<Int, String> = code() to (body() ?: errorBody())?.string().orEmpty()
}

private const val HTTP_NOT_FOUND = 404
