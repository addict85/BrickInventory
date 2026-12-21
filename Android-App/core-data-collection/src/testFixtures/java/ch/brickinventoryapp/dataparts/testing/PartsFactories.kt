package ch.brickinventoryapp.dataparts.testing

import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataparts.MinifigsRepositoryImpl
import ch.brickinventoryapp.dataparts.PartsRepositoryImpl
import ch.brickinventoryapp.dataremote.api.MinifigsApi
import ch.brickinventoryapp.dataremote.api.PartsApi
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.OfflineStore

// The parts area's repositories without Hilt, with the test defaults core-data's Factories describe.

fun testPartsRepository(api: PartsApi, store: OfflineStore = TestStore()): PartsRepository =
    PartsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)

fun testMinifigsRepository(api: MinifigsApi, store: OfflineStore = TestStore()): MinifigsRepository =
    MinifigsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)
