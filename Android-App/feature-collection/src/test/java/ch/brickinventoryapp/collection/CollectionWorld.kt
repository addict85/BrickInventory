package ch.brickinventoryapp.collection

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryFigures
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.ScanLookup
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailSources
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.WantedItemDetail
import ch.brickinventoryapp.collection.ui.viewmodel.WantedListViewModel
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.state.purchases.PurchasesViewModel
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.ui.testing.driveUntil
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow

/** The sample world with the collection's ViewModels, as the app's photos had them. */
internal class CollectionWorld(texts: Texts) : SampleWorld(texts) {
    fun gallery() = t.track(
        GalleryViewModel(
            t.area(),
            t.scrollMemory,
            testSetsRepository(t.api),
            t.accountView,
            GalleryFigures(testFinancesRepository(t.api), t.changes),
            SavedStateHandle()
        )
    ).shown { it.galleryState }.shown { it.prices }

    fun setDetail() = t.track(
        SetDetailViewModel(
            t.area(),
            t.sets(),
            SetDetailSources(
                t.setCatalog(),
                testFinancesRepository(t.api),
                testHouseholdRepository(t.api),
                t.alerts(),
                t.missingParts
            ),
            t.setFiles(),
            noFiles,
            SavedStateHandle(mapOf("setNumber" to SET))
        )
    ).shown { it.setDetailState }

    fun wantedList() = t.track(
        WantedListViewModel(
            t.area(),
            t.wantedList(),
            t.alerts(),
            t.accountView,
            WantedItemDetail(testCatalogRepository(t.api), t.wantedList(), testFinancesRepository(t.api)),
            ScanLookup(t.setCatalog(), testCatalogRepository(t.api)),
            SavedStateHandle()
        )
    ).shown { it.wantedState }

    fun entry() = t.track(
        EntryViewModel(
            t.area(),
            testSetsRepository(t.api),
            ScanLookup(t.setCatalog(), testCatalogRepository(t.api)),
            t.wantedList(),
            object : SetCreator {
                override fun create(
                    setNumber: String,
                    quantity: Int,
                    purchasePrice: Money?,
                    condition: Condition?,
                    ownerUserId: Int?,
                    storage: String?
                ): Flow<SetCreateStep> = emptyFlow()
            },
            SavedStateHandle()
        )
    )

    fun purchases() = t.track(
        PurchasesViewModel(
            t.area(),
            t.changes,
            testHouseholdRepository(t.api),
            testFinancesRepository(t.api),
            testPartsRepository(t.api),
            testMinifigsRepository(t.api)
        )
    )

    /** Drives the main looper until the world rests: it answers in ticks, the images load there too. */
    fun settle(name: String, ready: () -> Boolean, condition: () -> Any?) =
        driveUntil(name, requests = { paths.requests.size }, condition = condition, ready = ready)
}
