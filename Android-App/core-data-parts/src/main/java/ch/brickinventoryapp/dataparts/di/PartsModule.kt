package ch.brickinventoryapp.dataparts.di

import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.parts.PartsLookupRepository
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataapi.parts.StorageLocationsRepository
import ch.brickinventoryapp.dataparts.MinifigsRepositoryImpl
import ch.brickinventoryapp.dataparts.PartsRepositoryImpl
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** The parts area's repositories (parts, minifigures, storage locations) as the interfaces of core-data-api. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class PartsModule {
    @Binds abstract fun parts(r: PartsRepositoryImpl): PartsRepository

    @Binds abstract fun partsLookup(r: PartsRepositoryImpl): PartsLookupRepository

    @Binds abstract fun storageLocations(r: PartsRepositoryImpl): StorageLocationsRepository

    @Binds abstract fun minifigs(r: MinifigsRepositoryImpl): MinifigsRepository
}
