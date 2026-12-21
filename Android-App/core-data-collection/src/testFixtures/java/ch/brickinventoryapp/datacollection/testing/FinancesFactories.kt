package ch.brickinventoryapp.datacollection.testing

import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.datacollection.finances.FinancesRepositoryImpl
import ch.brickinventoryapp.datacollection.finances.VouchersRepositoryImpl
import ch.brickinventoryapp.dataremote.api.FinancesApi
import ch.brickinventoryapp.dataremote.api.VouchersApi
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.OfflineStore

// The finances area's repositories without Hilt, with the test defaults core-data's Factories describe.

fun testVouchersRepository(api: VouchersApi, store: OfflineStore = TestStore()): VouchersRepository =
    VouchersRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)

fun testFinancesRepository(api: FinancesApi, store: OfflineStore = TestStore()): FinancesRepository = FinancesRepositoryImpl(api, store)
