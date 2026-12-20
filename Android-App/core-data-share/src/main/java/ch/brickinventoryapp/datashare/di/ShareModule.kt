package ch.brickinventoryapp.datashare.di

import ch.brickinventoryapp.dataapi.session.GuestShareCleanup
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedPdfs
import ch.brickinventoryapp.datashare.OwnSharesRepositoryImpl
import ch.brickinventoryapp.datashare.ShareRepositoryImpl
import ch.brickinventoryapp.datashare.SharedContentImpl
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** The guest's shares (own client per share server) and the owner's list of shares given. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class ShareModule {
    @Binds abstract fun shares(r: ShareRepositoryImpl): ShareRepository

    @Binds abstract fun sharedContent(r: SharedContentImpl): SharedContent

    @Binds abstract fun sharedPdfs(r: ShareRepositoryImpl): SharedPdfs

    @Binds abstract fun ownShares(r: OwnSharesRepositoryImpl): OwnSharesRepository

    @Binds abstract fun guestShareCleanup(r: ShareRepositoryImpl): GuestShareCleanup
}
