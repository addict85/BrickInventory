package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.contract.MissingPartsResponse
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.write
import ch.brickinventoryapp.dataapi.collection.MissingPartsRepository
import ch.brickinventoryapp.dataapi.collection.StoredMissing
import ch.brickinventoryapp.dataapi.collection.UnsentMissing
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OutboxItem
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.readOne
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
internal class MissingPartsRepositoryImpl @Inject constructor(
    private val api: SetsApi,
    private val store: OfflineStore,
) : MissingPartsRepository {
    /**
     * The lists being saved right now, by set: until an answer comes nothing waits in the outbox, and the set detail
     * opened meanwhile would show the count from before.
     */
    private val saveState = MutableStateFlow(SaveState())

    private data class SaveState(val saving: Map<String, MissingParts> = emptyMap(), val saves: Map<String, Int> = emptyMap())

    override suspend fun load(setNumber: String): Outcome<StoredMissing> {
        // Before the server is asked: what is sent while the question runs may be missing from its answer.
        val waiting = saveState.value.saving[setNumber] ?: store.queue.items().first().missingOf(setNumber)
        return when (val r = safeCall { api.getMissingParts(setNumber) }.promised({ it.success }) { it }) {
            is Outcome.Success -> r.mapData { StoredMissing(it.owned, it.owned, waiting?.takeIf { _ -> it.owned } ?: it.asMissing()) }
            is Outcome.Failure -> if (r.unknown) Outcome.Success(StoredMissing(held(setNumber), kept = false)) else r
        }
    }

    /** An older server cannot say whether the set is owned; the gallery's store can. */
    private suspend fun held(setNumber: String) = store.readOne(Slots.SETS, setNumber) { it.setNumber == setNumber } != null

    override suspend fun save(setNumber: String, missing: MissingParts): Outcome<Unit> {
        saveState.update { it.copy(saving = it.saving + (setNumber to missing)) }
        try {
            val r = store.write(Editing.SetMissing(setNumber, missing), { }, { Outcome.Success(Unit) }) { key ->
                safeCall { api.putMissingParts(setNumber, missing.asRequest(), key) }.promised({ it.success }) { }
            }
            return if (r is Outcome.Failure && r.unknown) Outcome.Success(Unit) else r
        } finally {
            // A newer list of the same set may be waiting behind this one.
            saveState.update {
                val left = if (it.saving[setNumber] === missing) it.saving - setNumber else it.saving
                SaveState(left, it.saves + (setNumber to (it.saves[setNumber] ?: 0) + 1))
            }
        }
    }

    override fun observeUnsent(setNumber: String): Flow<UnsentMissing> =
        combine(saveState, store.queue.items()) { h, waiting ->
            UnsentMissing((h.saving[setNumber] ?: waiting.missingOf(setNumber))?.total, h.saves[setNumber] ?: 0)
        }.distinctUntilChanged()

    override suspend fun importParts(setNumber: String): Outcome<Unit> =
        safeCall { api.importSetParts(setNumber) }.promised({ it.success }) { }
}

private fun List<OutboxItem>.missingOf(setNumber: String): MissingParts? =
    mapNotNull { it.editing as? Editing.SetMissing }.lastOrNull { it.setNumber == setNumber }?.missing

/** No such route or no such set: in both cases there is nothing to keep the list with. */
private val Outcome.Failure.unknown: Boolean get() = this is Outcome.Failure.Server && status == HTTP_NOT_FOUND

private fun MissingPartsResponse.asMissing() = MissingParts(
    parts.associate { PartialKey(it.partNumber, it.colorId) to it.quantity },
    minifigs.associate { it.figNumber to it.quantity },
)

private const val HTTP_NOT_FOUND = 404
