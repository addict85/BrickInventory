package ch.brickinventoryapp.datacollection.di

import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.collection.MissingPartsRepository
import ch.brickinventoryapp.dataapi.collection.SetCreator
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
import ch.brickinventoryapp.datacollection.stream.CreateWithStore
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** The collection area's repositories (sets, wishlist, alerts, catalog, set creation) as the interfaces of core-data-api. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class CollectionModule {
    @Binds abstract fun sets(r: SetsRepositoryImpl): SetsRepository

    @Binds abstract fun trash(r: SetsRepositoryImpl): SetsRepository.Trash

    @Binds abstract fun missingParts(r: MissingPartsRepositoryImpl): MissingPartsRepository

    @Binds abstract fun wanted(r: WantedRepositoryImpl): WantedRepository

    @Binds abstract fun priceAlarms(r: AlarmRepositoryImpl): AlarmRepository

    @Binds abstract fun setCatalog(r: SetCatalogRepositoryImpl): SetCatalogRepository

    @Binds abstract fun setFiles(r: SetFilesRepositoryImpl): SetFilesRepository

    @Binds abstract fun catalog(r: CatalogRepositoryImpl): CatalogRepository

    @Binds abstract fun setCreator(c: CreateWithStore): SetCreator
}
