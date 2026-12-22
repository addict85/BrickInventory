package ch.brickinventoryapp.parts

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.parts.ui.viewmodel.MinifigsViewModel
import ch.brickinventoryapp.parts.ui.viewmodel.PartsViewModel
import ch.brickinventoryapp.state.purchases.PurchasesViewModel
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.ui.testing.driveUntil

/** The sample world with the ViewModels of parts and figures, as the app's photos had them. */
internal class PartsWorld(texts: Texts) : SampleWorld(texts) {
    fun parts() = t.track(
        PartsViewModel(
            t.area(),
            t.changes,
            t.scrollMemory,
            testPartsRepository(t.api),
            t.accountView,
            SavedStateHandle()
        )
    ).shown { it.partsState }

    fun figures() = t.track(
        MinifigsViewModel(
            t.area(),
            t.changes,
            testMinifigsRepository(t.api),
            t.accountView,
            SavedStateHandle()
        )
    ).shown { it.minifigsState }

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
