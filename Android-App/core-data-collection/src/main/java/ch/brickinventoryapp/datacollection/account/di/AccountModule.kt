package ch.brickinventoryapp.datacollection.account.di

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.AccountSettingsRepository
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.account.AcquisitionsRepository
import ch.brickinventoryapp.dataapi.account.BackgroundJobsRepository
import ch.brickinventoryapp.dataapi.account.DeviceAccessRepository
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.dataapi.account.ServerCacheRepository
import ch.brickinventoryapp.dataapi.account.SignInRepository
import ch.brickinventoryapp.datacollection.account.AccountRepositoryImpl
import ch.brickinventoryapp.datacollection.account.HouseholdRepositoryImpl
import ch.brickinventoryapp.datacollection.account.ManagementRepositoryImpl
import ch.brickinventoryapp.datacollection.account.StoreAccountView
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** The account area's repositories as the interfaces of core-data-api; only the app's Hilt graph sees the implementations. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class AccountModule {
    @Binds abstract fun household(r: HouseholdRepositoryImpl): HouseholdRepository

    @Binds abstract fun acquisitions(r: HouseholdRepositoryImpl): AcquisitionsRepository

    @Binds abstract fun account(r: AccountRepositoryImpl): AccountRepository

    @Binds abstract fun signIn(r: AccountRepositoryImpl): SignInRepository

    @Binds abstract fun deviceAccess(r: AccountRepositoryImpl): DeviceAccessRepository

    @Binds abstract fun accountSettings(r: AccountRepositoryImpl): AccountSettingsRepository

    @Binds abstract fun management(r: ManagementRepositoryImpl): ManagementRepository

    @Binds abstract fun backgroundJobs(r: ManagementRepositoryImpl): BackgroundJobsRepository

    @Binds abstract fun serverCache(r: ManagementRepositoryImpl): ServerCacheRepository

    @Binds abstract fun accountView(v: StoreAccountView): AccountView
}
