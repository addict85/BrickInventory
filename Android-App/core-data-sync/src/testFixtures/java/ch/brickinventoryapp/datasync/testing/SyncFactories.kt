package ch.brickinventoryapp.datasync.testing

import ch.brickinventoryapp.data.testing.BrickApiService
import ch.brickinventoryapp.data.testing.testMinifigsRepository
import ch.brickinventoryapp.data.testing.testPartsRepository
import ch.brickinventoryapp.data.testing.testSetsRepository
import ch.brickinventoryapp.data.testing.testWantedRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.datasync.StoreStockReconciliation
import ch.brickinventoryapp.offline.OfflineStore

/** Sets, parts and figures on one shared [store]. */
fun testStockReconciliation(api: BrickApiService, store: OfflineStore): StockReconciliation =
    StoreStockReconciliation(
        testSetsRepository(api, store),
        testWantedRepository(api, store),
        testPartsRepository(api, store),
        testMinifigsRepository(api, store),
        store,
    )
