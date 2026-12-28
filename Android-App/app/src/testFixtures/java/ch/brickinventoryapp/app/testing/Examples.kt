package ch.brickinventoryapp.app.testing

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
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
import ch.brickinventoryapp.dataapi.parts.ExportResult
import ch.brickinventoryapp.dataapi.parts.PartListsExport
import ch.brickinventoryapp.dataapi.parts.PdfFailure
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.datacollection.testing.testVouchersRepository
import ch.brickinventoryapp.dataremote.testing.InMemoryChartPeriod
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceViewModel
import ch.brickinventoryapp.finances.ui.viewmodel.VoucherViewModel
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartListJob
import ch.brickinventoryapp.model.domain.PdfProgress
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.parts.ui.PartListsSource
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.ResolvedSet
import ch.brickinventoryapp.parts.ui.WantedExport
import ch.brickinventoryapp.parts.ui.viewmodel.MinifigsViewModel
import ch.brickinventoryapp.parts.ui.viewmodel.PartListViewModel
import ch.brickinventoryapp.parts.ui.viewmodel.PartsViewModel
import ch.brickinventoryapp.parts.ui.viewmodel.SetBuildListViewModel
import ch.brickinventoryapp.state.purchases.PurchasesViewModel
import ch.brickinventoryapp.state.testing.NumbersTexts
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf

/** The sample world of every area (SampleWorld) and the ViewModels against it. */
object Examples {
    const val SET = SampleWorld.SET

    val RESPONSES get() = SampleWorld.RESPONSES

    val noFiles get() = SampleWorld.noFiles

    /** One server per test; [close] tears it down again. */
    class World(texts: Texts = NumbersTexts, responses: Array<Pair<String, String>> = RESPONSES) : SampleWorld(texts, responses) {
        fun gallery(handle: SavedStateHandle = SavedStateHandle()) = t.track(
            GalleryViewModel(
                t.area(),
                t.scrollMemory,
                t.sets(),
                t.accountView,
                GalleryFigures(testFinancesRepository(t.api), t.changes),
                handle
            )
        ).shown { it.galleryState }.shown { it.prices }
        fun parts(
            handle: SavedStateHandle = SavedStateHandle()
        ) = t.track(
            PartsViewModel(t.area(), t.changes, t.scrollMemory, testPartsRepository(t.api), t.accountView, handle)
        ).shown { it.partsState }
        fun figures(
            handle: SavedStateHandle = SavedStateHandle()
        ) = t.track(MinifigsViewModel(t.area(), t.changes, testMinifigsRepository(t.api), t.accountView, handle)).shown { it.minifigsState }
        fun finances(handle: SavedStateHandle = SavedStateHandle()) =
            t.track(
                FinanceViewModel(t.area(), t.changes, testFinancesRepository(t.api), handle, InMemoryChartPeriod())
            ).shown { it.financeState }
        fun wantedList(
            handle: SavedStateHandle = SavedStateHandle()
        ) = t.track(
            WantedListViewModel(
                t.area(),
                t.wantedList(),
                t.alerts(),
                t.accountView,
                WantedItemDetail(testCatalogRepository(t.api), t.wantedList(), testFinancesRepository(t.api)),
                ScanLookup(t.setCatalog(), testCatalogRepository(t.api)),
                handle
            )
        ).shown { it.wantedState }
        fun setDetail(
            handle: SavedStateHandle = SavedStateHandle(mapOf("setNumber" to SET))
        ) = t.track(
            SetDetailViewModel(
                t.area(),
                t.sets(),
                SetDetailSources(t.setCatalog(), testFinancesRepository(t.api), testHouseholdRepository(t.api), t.alerts(), t.missingParts),
                t.setFiles(),
                noFiles,
                handle
            )
        ).shown { it.setDetailState }

        /** The build list without network: [resolve] delivers name and parts per set number, all of them in the own stock. */
        private fun partLists(resolve: (String) -> ResolvedSet) = object : PartListsSource {
            override suspend fun resolveSetAt(setNumber: String, serverUrl: String) = Outcome.Success(resolve(setNumber))
            override suspend fun withInventory(parts: List<PlPart>, looseOnly: Boolean, withSubAccounts: Boolean) = parts
            override fun sorted(parts: Collection<PlPart>) = parts.toList()
        }

        fun buildList(
            handle: SavedStateHandle = SavedStateHandle(),
            resolve: (String) -> ResolvedSet = { error("nothing to resolve") }
        ) =
            t.track(
                PartListViewModel(
                    t.session,
                    t.hints,
                    partLists(resolve),
                    object : PartListsExport {
                        override val progress = flowOf<PdfProgress?>(null)
                        override suspend fun generate(job: PartListJob): ExportResult =
                            ExportResult.Failure(PdfFailure.Fetch(Outcome.Failure.Network()))
                        override fun open(chooserTitle: String) = Unit
                    },
                    WantedExport(t.setCatalog()),
                    handle,
                    // The examples run on the main looper; grouping there keeps them deterministic.
                    kotlinx.coroutines.Dispatchers.Main,
                )
            )

        /** The build list opened from a set's detail; what is missing goes to the sample server. */
        fun setBuildList(handle: SavedStateHandle, resolve: (String) -> ResolvedSet) = t.track(
            SetBuildListViewModel(t.area(), partLists(resolve), t.missingParts, WantedExport(t.setCatalog()), handle)
        )

        fun entry(handle: SavedStateHandle = SavedStateHandle()) = t.track(
            EntryViewModel(
                t.area(),
                testSetsRepository(
                    t.api
                ),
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
                handle
            )
        )
        fun settings() = t.track(
            SettingsViewModel(
                t.area(),
                t.sync,
                testAccountRepository(t.api),
                t.alerts(),
                testPartsRepository(t.api)
            )
        ).shown { it.storageState }.shown { it.alarmOverview }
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
        fun vouchers(handle: SavedStateHandle = SavedStateHandle()) = t.track(
            VoucherViewModel(
                testVouchersRepository(t.api),
                texts,
                noFiles,
                t.messages,
                testAccountRepository(t.api),
                handle,
                t.session,
                testPasskeyOrigin()
            )
        ).shown { it.state }
    }
}
