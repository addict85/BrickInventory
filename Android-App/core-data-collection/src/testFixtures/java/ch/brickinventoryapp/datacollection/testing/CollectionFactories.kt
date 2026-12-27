package ch.brickinventoryapp.datacollection.testing

import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.collection.MissingPartsRepository
import ch.brickinventoryapp.dataapi.collection.SetFilesRepository
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.datacollection.AlarmRepositoryImpl
import ch.brickinventoryapp.datacollection.MissingPartsRepositoryImpl
import ch.brickinventoryapp.datacollection.SetFilesRepositoryImpl
import ch.brickinventoryapp.datacollection.SetsRepositoryImpl
import ch.brickinventoryapp.datacollection.WantedRepositoryImpl
import ch.brickinventoryapp.datacollection.catalog.CatalogRepositoryImpl
import ch.brickinventoryapp.datacollection.catalog.SetCatalogRepositoryImpl
import ch.brickinventoryapp.dataremote.api.CatalogApi
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.offline.OfflineStore

// The collection area's repositories without Hilt, with the test defaults core-data's Factories describe.

fun testSetsRepository(api: SetsApi, store: OfflineStore = TestStore()): SetsRepository =
    SetsRepositoryImpl(api, store, RetryPolicy.ONCE)

fun testTrashRepository(api: SetsApi): SetsRepository.Trash = SetsRepositoryImpl(api, TestStore(), RetryPolicy.ONCE)

fun testWantedRepository(api: SetsApi, store: OfflineStore = TestStore()): WantedRepository =
    WantedRepositoryImpl(api, store, RetryPolicy.ONCE)

fun testAlarmRepository(api: SetsApi, store: OfflineStore = TestStore()): AlarmRepository =
    AlarmRepositoryImpl(api, store, RetryPolicy.ONCE)

fun testMissingPartsRepository(api: SetsApi, store: OfflineStore = TestStore()): MissingPartsRepository =
    MissingPartsRepositoryImpl(api, store)

fun testSetCatalogRepository(api: SetsApi): SetCatalogRepository =
    SetCatalogRepositoryImpl(api)

fun testSetFilesRepository(api: SetsApi): SetFilesRepository =
    SetFilesRepositoryImpl(api)

fun testCatalogRepository(api: CatalogApi, store: OfflineStore = TestStore()): CatalogRepository =
    CatalogRepositoryImpl(api, store, RetryPolicy.ONCE)
