package ch.brickinventoryapp.datacollection.stream

import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.api.adoptGalleryRow
import ch.brickinventoryapp.dataremote.api.galleryRow
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import javax.inject.Inject

/**
 * Creating via the event stream updates the store like every other
 * write path: the gallery shows the set as soon as the server reports „done“.
 */
internal class CreateWithStore @Inject constructor(
    private val stream: SetCreateSseClient,
    private val store: OfflineStore,
    private val api: SetsApi,
) : SetCreator {
    override fun create(
        setNumber: String,
        quantity: Int,
        purchasePrice: Money?,
        condition: Condition?,
        ownerUserId: Int?,
        storage: String?,
    ): Flow<SetCreateStep> = create(
        EntryRequest(
            setNumber = setNumber,
            quantity = quantity,
            purchasePrice = purchasePrice,
            condition = condition,
            owner = ownerUserId,
            storageLocation = storage
        )
    )

    override fun create(request: EntryRequest): Flow<SetCreateStep> = flow {
        val setNumber = request.setNumber
        val before = store.area()
        stream.create(request).collect { s ->
            val e = (s as? SetCreateStep.Done)?.outcome
            if (e != null && !e.present && before != null && store.area() == before) {
                val number = e.number ?: setNumber
                // The stream has already supplemented the set: its server row carries name and image,
                // the bare local row only the number until the gallery reload ends.
                val row = api.galleryRow(number)
                if (row != null) {
                    store.adoptGalleryRow(row, before, replaces = setNumber)
                } else {
                    store.applyChange(Editing.RecordSet(request.copy(setNumber = number)), before)
                }
            }
            emit(s)
        }
    }
}
