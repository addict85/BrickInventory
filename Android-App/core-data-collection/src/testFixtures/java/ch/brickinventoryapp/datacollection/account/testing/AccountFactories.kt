package ch.brickinventoryapp.datacollection.account.testing

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.datacollection.account.AccountRepositoryImpl
import ch.brickinventoryapp.datacollection.account.HouseholdRepositoryImpl
import ch.brickinventoryapp.datacollection.account.ManagementRepositoryImpl
import ch.brickinventoryapp.datacollection.account.StoreAccountView
import ch.brickinventoryapp.dataremote.account.SignInBinding
import ch.brickinventoryapp.dataremote.api.AccountApi
import ch.brickinventoryapp.dataremote.api.HouseholdApi
import ch.brickinventoryapp.dataremote.api.ManagementApi
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.dataremote.testing.BrickApiService
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.network.util.ProofOrigin
import ch.brickinventoryapp.offline.OfflineStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers

// The account area's repositories without Hilt, with the test defaults core-data's Factories describe.

fun testAccountRepository(api: AccountApi): AccountRepository = AccountRepositoryImpl(api, BrickJson, SignInBinding.NONE, ProofOrigin())

fun testHouseholdRepository(api: HouseholdApi, store: OfflineStore = TestStore()): HouseholdRepository =
    HouseholdRepositoryImpl(api, store)

fun testManagementRepository(api: ManagementApi, io: CoroutineDispatcher = Dispatchers.IO): ManagementRepository =
    ManagementRepositoryImpl(api, io)

/** The view over chosen accounts; with the same [store] as the repositories, so writing asks it again. */
fun testAccountView(api: BrickApiService, store: OfflineStore = TestStore()): AccountView =
    StoreAccountView(api, api, api, store, RetryPolicy.ONCE)
