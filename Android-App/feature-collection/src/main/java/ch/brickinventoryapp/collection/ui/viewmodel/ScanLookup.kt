package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.model.domain.BarcodeView
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.outcome.Outcome
import javax.inject.Inject

/**
 * What a scan asks before anything is entered: which set a barcode is, whether the set is
 * already in view, and what the catalog knows about it (including „already owned“). Only
 * questions, nothing written; adding stays with the ViewModel.
 */
class ScanLookup @Inject constructor(
    private val setCatalog: SetCatalogRepository,
    private val catalog: CatalogRepository,
) {
    internal suspend fun barcode(value: String): Outcome<BarcodeView> = setCatalog.resolveBarcode(value)

    /** The set number as it stands in view; null if it is not there. */
    internal suspend fun inView(setNumber: String): Outcome<String?> = setCatalog.getSetExists(setNumber)

    internal suspend fun catalogDetail(setNumber: String): Outcome<CatalogDetailView?> = catalog.getCatalogSetDetail(setNumber)
}
