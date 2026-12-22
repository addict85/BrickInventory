package ch.brickinventoryapp.datasync.testing

import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.datacollection.testing.testWantedRepository
import ch.brickinventoryapp.dataremote.testing.BrickApiService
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
