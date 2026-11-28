package ch.brickinventoryapp.collection

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.WantedListViewModel
import ch.brickinventoryapp.data.testing.testCatalogRepository
import ch.brickinventoryapp.data.testing.testFinancesRepository
import ch.brickinventoryapp.data.testing.testHouseholdRepository
import ch.brickinventoryapp.data.testing.testMinifigsRepository
import ch.brickinventoryapp.data.testing.testPartsRepository
import ch.brickinventoryapp.data.testing.testSetsRepository
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.ui.viewmodel.PurchasesViewModel
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.ui.testing.driveUntil
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow

/** The sample world with the collection's ViewModels, as the app's photos had them. */
internal class CollectionWorld(texts: Texts) : SampleWorld(texts) {
    fun gallery() = t.track(GalleryViewModel(t.session, t.filter(), t.hints, t.changes, t.scrollMemory, testSetsRepository(t.api),
        t.accountView, testFinancesRepository(t.api), SavedStateHandle())).shown { it.galleryState }.shown { it.prices }

    fun setDetail() = t.track(SetDetailViewModel(t.session, t.filter(), t.hints, t.sets(), t.setCatalog(), t.alerts(), t.setFiles(),
        testFinancesRepository(t.api), testHouseholdRepository(t.api), noFiles,
        SavedStateHandle(mapOf("setNumber" to SET)))).shown { it.setDetailState }

    fun wantedList() = t.track(WantedListViewModel(t.session, t.filter(), t.hints, t.wantedList(), t.alerts(), t.accountView,
        testCatalogRepository(t.api), testFinancesRepository(t.api), SavedStateHandle())).shown { it.wantedState }

    fun entry() = t.track(EntryViewModel(t.session, t.filter(), t.hints, testSetsRepository(t.api), t.setCatalog(), t.wantedList(),
        testCatalogRepository(t.api), object : SetCreator {
            override fun create(setNumber: String, quantity: Int, purchasePrice: Money?, condition: Condition?,
                                ownerUserId: Int?, storage: String?): Flow<SetCreateStep> = emptyFlow()
        }, SavedStateHandle()))

    fun purchases() = t.track(PurchasesViewModel(t.session, t.filter(), t.hints, t.changes, testHouseholdRepository(t.api), t.sets(),
        testFinancesRepository(t.api), testPartsRepository(t.api), testMinifigsRepository(t.api)))

    /** Drives the main looper until the world rests: it answers in ticks, the images load there too. */
    fun settle(name: String, ready: () -> Boolean, condition: () -> Any?) =
        driveUntil(name, requests = { paths.requests.size }, condition = condition, ready = ready)
}
