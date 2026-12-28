package ch.brickinventoryapp.dataremote.api

import ch.brickinventoryapp.contract.PdfJobPart
import ch.brickinventoryapp.contract.PdfJobRequest
import ch.brickinventoryapp.contract.PdfJobSet
import ch.brickinventoryapp.contract.PdfJobState
import ch.brickinventoryapp.contract.SecondFactorRequest
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.PartListJob
import ch.brickinventoryapp.model.domain.PdfJobStatus
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.trust.SessionBound
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Slots
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

// Wire mappings more than one area module uses (or core-data-sync, core-data-share): they lie
// in the transport so that no area module has to know another.

/**
 * Page size of the gallery, as in the web app (`public/js/collection.js`): two
 * sizes would give two scrolling experiences for the same stock.
 */
public const val GALLERY_PAGE_SIZE: Int = 60

/** The step-up proof in the wire format of the steps that take SecondFactorRequest. */
public fun StepUpProof.asRequest(): SecondFactorRequest =
    SecondFactorRequest(password = password, code = code, passkey = passkeyJson(passkey))

/** The assertion as a JSON object; something unreadable goes as no passkey, and the server asks again. */
public fun passkeyJson(json: String?): JsonObject? =
    json?.let { runCatching { Json.parseToJsonElement(it).jsonObject }.getOrNull() }

public fun PartListJob.asRequest(): PdfJobRequest = PdfJobRequest(
    sets = sets.map { PdfJobSet(setNumber = it.number, name = it.name) },
    parts = rows.map { row ->
        PdfJobPart(
            partNumber = row.number, blPartNumber = row.blNumber, partName = row.name, colorName = row.colorName,
            colorHex = row.colorHex, colorId = row.colorId, quantity = row.quantity, isFig = row.figure,
            imageUrl = row.image, imageLocal = row.imageLocal
        )
    },
)

public fun PdfJobState.asStatus(): PdfJobStatus = PdfJobStatus(status = status, error = error, restSeconds = etaSeconds)

/**
 * The server's tile of one set. The local row of a new set knows only number and quantity, and
 * reloading the whole gallery takes seconds with a large collection: until then the tile showed
 * neither name nor image. Null when the fetch fails; the full reload still follows. With a [session] the request
 * is refused once that session has ended, so the outbox never asks another account's server for its set.
 */
public suspend fun SetsApi.galleryRow(setNumber: String, session: SessionBound? = null): SetView? =
    when (val r = safeCall { getSet(setNumber, session) }) {
        is Outcome.Success -> r.data.set?.asView()
        is Outcome.Failure -> null
    }

/** Replaces the set's row in the store, unless the account changed while fetching. */
public suspend fun OfflineStore.adoptGalleryRow(row: SetView, before: String?, replaces: String? = null) {
    if (before != null && area() == before) adoptOne(Slots.SETS, row, before, replaces)
}
