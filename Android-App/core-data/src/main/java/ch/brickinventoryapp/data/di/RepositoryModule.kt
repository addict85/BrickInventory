package ch.brickinventoryapp.data.di

import ch.brickinventoryapp.data.account.AccountDataDeleter
import ch.brickinventoryapp.data.account.AccountDataDeletion
import ch.brickinventoryapp.data.account.AccountRepositoryImpl
import ch.brickinventoryapp.data.account.BindingReset
import ch.brickinventoryapp.data.account.BindingSchedule
import ch.brickinventoryapp.data.account.HouseholdRepositoryImpl
import ch.brickinventoryapp.data.account.ManagementRepositoryImpl
import ch.brickinventoryapp.data.account.RequestBindingImpl
import ch.brickinventoryapp.data.account.SignInBinding
import ch.brickinventoryapp.data.account.StepBindingImpl
import ch.brickinventoryapp.data.account.StoreAccountView
import ch.brickinventoryapp.data.account.WorkManagerBinding
import ch.brickinventoryapp.data.catalog.CatalogRepositoryImpl
import ch.brickinventoryapp.data.catalog.SetCatalogRepositoryImpl
import ch.brickinventoryapp.data.collection.AlarmRepositoryImpl
import ch.brickinventoryapp.data.collection.SetFilesRepositoryImpl
import ch.brickinventoryapp.data.collection.SetsRepositoryImpl
import ch.brickinventoryapp.data.collection.WantedRepositoryImpl
import ch.brickinventoryapp.data.device.SecurityLoginTrust
import ch.brickinventoryapp.data.device.SecurityPasskeyOrigin
import ch.brickinventoryapp.data.device.ServerTrustRepository
import ch.brickinventoryapp.data.finances.FinancesRepositoryImpl
import ch.brickinventoryapp.data.finances.VouchersRepositoryImpl
import ch.brickinventoryapp.data.local.StoreStockReconciliation
import ch.brickinventoryapp.data.parts.MinifigsRepositoryImpl
import ch.brickinventoryapp.data.parts.PartsRepositoryImpl
import ch.brickinventoryapp.data.share.OwnSharesRepositoryImpl
import ch.brickinventoryapp.data.share.ShareRepositoryImpl
import ch.brickinventoryapp.data.util.AppCompatLanguage
import ch.brickinventoryapp.data.util.InstructionStore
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
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.collection.SetFilesRepository
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.dataapi.device.LoginTrust
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.finances.PriceHistoryRepository
import ch.brickinventoryapp.dataapi.finances.ValuationRepository
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.dataapi.instructions.InstructionFiles
import ch.brickinventoryapp.dataapi.language.AppLanguage
import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.parts.PartsLookupRepository
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataapi.parts.StorageLocationsRepository
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedPdfs
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.resources.LocalizedLanguage
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** The repositories as interfaces; whoever needs one does not see the implementation. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class RepositoryModule {
    @Binds abstract fun sets(r: SetsRepositoryImpl): SetsRepository

    @Binds abstract fun trash(r: SetsRepositoryImpl): SetsRepository.Trash

    @Binds abstract fun wanted(r: WantedRepositoryImpl): WantedRepository

    @Binds abstract fun priceAlarms(r: AlarmRepositoryImpl): AlarmRepository

    @Binds abstract fun setCatalog(r: SetCatalogRepositoryImpl): SetCatalogRepository

    @Binds abstract fun setFiles(r: SetFilesRepositoryImpl): SetFilesRepository

    @Binds abstract fun parts(r: PartsRepositoryImpl): PartsRepository

    @Binds abstract fun partsLookup(r: PartsRepositoryImpl): PartsLookupRepository

    @Binds abstract fun storageLocations(r: PartsRepositoryImpl): StorageLocationsRepository

    @Binds abstract fun finances(r: FinancesRepositoryImpl): FinancesRepository

    @Binds abstract fun valuation(r: FinancesRepositoryImpl): ValuationRepository

    @Binds abstract fun priceHistory(r: FinancesRepositoryImpl): PriceHistoryRepository

    @Binds abstract fun minifigs(r: MinifigsRepositoryImpl): MinifigsRepository

    @Binds abstract fun household(r: HouseholdRepositoryImpl): HouseholdRepository

    @Binds abstract fun acquisitions(r: HouseholdRepositoryImpl): AcquisitionsRepository

    @Binds abstract fun account(r: AccountRepositoryImpl): AccountRepository

    @Binds abstract fun shares(r: ShareRepositoryImpl): ShareRepository

    @Binds abstract fun sharedContent(r: ShareRepositoryImpl): SharedContent

    @Binds abstract fun sharedPdfs(r: ShareRepositoryImpl): SharedPdfs

    @Binds abstract fun ownShares(r: OwnSharesRepositoryImpl): OwnSharesRepository

    @Binds abstract fun signIn(r: AccountRepositoryImpl): SignInRepository

    @Binds abstract fun deviceAccess(r: AccountRepositoryImpl): DeviceAccessRepository

    @Binds abstract fun accountSettings(r: AccountRepositoryImpl): AccountSettingsRepository

    @Binds abstract fun management(r: ManagementRepositoryImpl): ManagementRepository

    @Binds abstract fun backgroundJobs(r: ManagementRepositoryImpl): BackgroundJobsRepository

    @Binds abstract fun serverCache(r: ManagementRepositoryImpl): ServerCacheRepository

    @Binds abstract fun catalog(r: CatalogRepositoryImpl): CatalogRepository

    @Binds abstract fun vouchers(r: VouchersRepositoryImpl): VouchersRepository

    @Binds abstract fun accountData(l: AccountDataDeletion): AccountDataDeleter

    @Binds abstract fun stepBinding(s: StepBindingImpl): StepBinding

    @Binds abstract fun requestBinding(r: RequestBindingImpl): RequestBinding

    @Binds abstract fun bindingReset(r: RequestBindingImpl): BindingReset

    @Binds abstract fun signInBinding(r: RequestBindingImpl): SignInBinding

    @Binds abstract fun bindingSchedule(w: WorkManagerBinding): BindingSchedule

    @Binds abstract fun stock(s: StoreStockReconciliation): StockReconciliation

    @Binds abstract fun accountView(v: StoreAccountView): AccountView

    @Binds abstract fun appLanguage(l: AppCompatLanguage): AppLanguage

    @Binds abstract fun localizedLanguage(l: AppCompatLanguage): LocalizedLanguage

    @Binds abstract fun instructionFiles(s: InstructionStore): InstructionFiles

    @Binds abstract fun trust(t: ServerTrustRepository): TrustRepository

    @Binds abstract fun passkeyOrigin(o: SecurityPasskeyOrigin): PasskeyOrigin

    @Binds abstract fun loginTrust(t: SecurityLoginTrust): LoginTrust
}
