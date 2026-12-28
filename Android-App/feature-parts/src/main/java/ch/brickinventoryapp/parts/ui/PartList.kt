package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.parts.PartsLookupRepository
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.IMG_PROXY
import ch.brickinventoryapp.parts.ui.screens.comparePartNumbers
import ch.brickinventoryapp.parts.ui.screens.plColorCollator
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject

@Module
@InstallIn(SingletonComponent::class)
internal interface PartListsModule {
    @Binds fun source(t: PartList): PartListsSource
}

/**
 * The temporary parts list: resolve a set into its parts and figures and
 * fetch one's own stock for them. Stateless — the list is held by
 * PartListViewModel; here only the flows against the repositories live.
 */
internal class PartList @Inject constructor(
    private val catalog: SetCatalogRepository,
    private val partsRepo: PartsLookupRepository,
) : PartListsSource {
    /** Name and rows of a set; identical parts (Rebrickable number + color) merged. */
    override suspend fun resolveSetAt(setNumber: String, serverUrl: String): Outcome<ResolvedSet> {
        // The CSV endpoints are not tied to the account and work for any set.
        val parts = when (val r = catalog.getSetPartsList(setNumber)) {
            is Outcome.Success -> r.data
            is Outcome.Failure -> return r
        }
        val figures = when (val r = catalog.getSetMinifigsList(setNumber)) {
            is Outcome.Success -> r.data
            // The server is there, only its source for figures is not: the parts still help.
            is Outcome.Failure.Refusal -> null
            is Outcome.Failure -> return r
        }
        // The name comes from the catalog (/sets/info), not from one's own stock: one enters
        // exactly the sets one does not have. Without it the number stands in; the list is complete.
        val setName = when (val r = catalog.getSetInfo(setNumber)) {
            is Outcome.Success -> r.data?.takeIf { it.isNotBlank() } ?: setNumber
            is Outcome.Failure -> setNumber
        }
        // Merged by the Rebrickable number, because the stock (withInventory) is queried by it;
        // several Rebrickable parts often share one BrickLink number. Figures as a whole, as in the web app.
        val deduped = mutableMapOf<String, PlPart>()
        for (p in parts) combineTogether(deduped, "${p.partNumber}|${p.colorId}", partRow(p, serverUrl))
        for (f in figures.orEmpty()) combineTogether(deduped, "fig:${f.figNumber}", minifigRow(f, serverUrl))
        return Outcome.Success(ResolvedSet(setName, deduped.values.toList(), complete = figures != null))
    }

    /** File a row under [key]; if it already exists, only its quantity is added. */
    private fun combineTogether(deduped: MutableMap<String, PlPart>, key: String, row: PlPart) {
        val existing = deduped[key]
        deduped[key] = existing?.copy(quantity = existing.quantity + row.quantity) ?: row
    }

    private fun partRow(p: PartView, serverUrl: String): PlPart {
        val blNum = p.blPartNumber ?: p.partNumber
        return PlPart(
            partNumber    = p.partNumber,
            blPartNumber  = blNum.takeIf { it != p.partNumber },
            partName      = p.partName ?: p.partNumber,
            colorName     = p.colorName ?: "",
            colorHex      = p.colorHex,
            colorId       = p.colorId,
            blColorId     = p.blColorId,
            quantity      = p.totalQuantity.takeIf { it > 0 } ?: 1,
            imageUrl      = imageViaServer(serverUrl.trimEnd('/'), p.imageLocal, p.imageUrl),
            imageLocal    = p.imageLocal
        )
    }

    /**
     * Images always via the server: image_local and paths are server-relative,
     * raw CDN addresses need the proxy's headers.
     */
    private fun imageViaServer(serverBase: String, imageLocal: String?, image: String?): String? = when {
        imageLocal != null -> "$serverBase$imageLocal"
        image == null -> null
        image.startsWith("/") -> "$serverBase$image"
        image.startsWith("https://") || image.startsWith("http://") ->
            // Not yet routed through the server: Coil must not ask a CDN directly.
            "$serverBase$IMG_PROXY?url=${java.net.URLEncoder.encode(image, "UTF-8")}"
        else -> "$serverBase$image"
    }

    private fun minifigRow(f: FigureView, serverUrl: String) = PlPart(
        partNumber   = f.figNumber,
        blPartNumber = f.figNumber,  // Figure numbers are the BrickLink numbers
        partName     = f.figName ?: f.figNumber,
        colorName    = "Minifiguren",
        colorHex     = "f5a800",
        quantity     = f.totalQuantity?.takeIf { it > 0 } ?: f.quantity,
        imageUrl     = f.imageUrl?.let {
            if (it.startsWith("/")) "${serverUrl}$it" else it
        },
        isFig        = true
    )

    /**
     * "Can I build this?" — the same list with `present` set, or null on an error. [looseOnly] counts only
     * parts that are not stuck in any set (otherwise one would have to take apart a different set);
     * [withSubAccounts] false queries only one's own account.
     */
    override suspend fun withInventory(
        parts: List<PlPart>,
        looseOnly: Boolean,
        withSubAccounts: Boolean,
    ): List<PlPart>? {
        if (parts.isEmpty()) return parts
        // Queried in REBRICKABLE spelling: that is exactly what also stands in
        // the parts table itself. The BrickLink number next to it is there for
        // the export and is not suited for matching.
        val request = parts.map { PartialKey(number = it.partNumber, color = it.colorId) }
        // The view comes from this screen, not from the parts tab's account
        // filter. `null` means "all accounts".
        val response = partsRepo.getOwnedParts(request, if (withSubAccounts) null else AccountSelection.Own)
        val stock = when (response) {
            is Outcome.Success -> response.data
            is Outcome.Failure -> return null
        }
        return parts.map { p ->
            val entry = stock[PartialKey(p.partNumber, p.colorId)]
            p.copy(present = if (entry == null) 0 else if (looseOnly) entry.loose else entry.total)
        }
    }

    override fun sorted(parts: Collection<PlPart>): List<PlPart> = parts.sortedWith { a, b ->
        val cmp = plColorCollator.compare(a.colorName, b.colorName)
        if (cmp != 0) {
            cmp
        } else {
            comparePartNumbers(a.blPartNumber ?: a.partNumber, b.blPartNumber ?: b.partNumber)
        }
    }
}
