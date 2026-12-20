package ch.brickinventoryapp.datacollection.di

import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.finances.PriceHistoryRepository
import ch.brickinventoryapp.dataapi.finances.ValuationRepository
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.datacollection.finances.FinancesRepositoryImpl
import ch.brickinventoryapp.datacollection.finances.VouchersRepositoryImpl
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** The finances area's repositories (values, price history, vouchers) as the interfaces of core-data-api. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class FinancesModule {
    @Binds abstract fun finances(r: FinancesRepositoryImpl): FinancesRepository

    @Binds abstract fun valuation(r: FinancesRepositoryImpl): ValuationRepository

    @Binds abstract fun priceHistory(r: FinancesRepositoryImpl): PriceHistoryRepository

    @Binds abstract fun vouchers(r: VouchersRepositoryImpl): VouchersRepository
}
