package ch.brickinventoryapp.data.di

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.preferencesDataStoreFile
import ch.brickinventoryapp.data.cache.CacheOwner
import ch.brickinventoryapp.data.device.SessionEnd
import ch.brickinventoryapp.data.redemption.RedemptionSource
import ch.brickinventoryapp.data.session.AccountStore
import ch.brickinventoryapp.data.stream.CreateWithStore
import ch.brickinventoryapp.data.token.ServerTokenRotator
import ch.brickinventoryapp.data.token.TokenParts
import ch.brickinventoryapp.data.token.TokenRotator
import ch.brickinventoryapp.data.token.TokenStore
import ch.brickinventoryapp.data.token.TokenSwap
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.dataapi.session.LoginStore
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.network.util.NetworkAddressRules
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.json.Json
import javax.inject.Singleton

/** Interfaces of the data layer and their implementations, where the data layer knows them. */
@Module
@InstallIn(SingletonComponent::class)
internal object DataModule {

    @Provides
    @Singleton
    fun provideJson(): Json = BrickJson

    /** The guard's address rules, for screens that must not know the network layer. */
    @Provides
    fun provideAddressRules(): AddressRules = NetworkAddressRules

    /** One DataStore per file and process; via Hilt instead of via an extension on Context. */
    @Provides
    @Singleton
    fun provideDataStore(
        @ApplicationContext context: Context,
    ): DataStore<Preferences> = PreferenceDataStoreFactory.create { context.preferencesDataStoreFile("app_prefs") }

    /** Whom the local store belongs to: the account areas read the token mirrors themselves. */
    @Provides
    fun provideCacheOwner(p: TokenParts): CacheOwner = p.areas

    /** The sign-out job comes from the stored ciphertext, not through TokenStore. */
    @Provides
    fun provideRedemptionSource(p: TokenParts): RedemptionSource = p.redemptions

    /** Sign-out writes under the same lock as sign-in and swap: the writer's job. */
    @Provides
    fun provideSessionEnd(p: TokenParts): SessionEnd = p.writer

    /**
     * The token swap. The clients need it, and it needs only [TokenRotator], which runs on its own client
     * without a rotation reason (NetworkModule): no cycle, so no Provider.
     */
    @Provides
    @Singleton
    fun provideTokenSwap(
        p: TokenStore,
        rotator: TokenRotator,
        @ApplicationScope area: CoroutineScope,
        lock: DeviceLock,
    ): TokenSwap = TokenSwap(
        state = { p.tokenStatus() },
        replace = { before, newValue, origin -> p.replaceSwappedToken(before, newValue, origin) },
        rotate = rotator::rotate,
        background = area,
        ready = { !lock.locked() },
    )
}

/** Where an implementation of the data layer answers for an interface: a binding, no code. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class DataBindings {
    @Binds abstract fun loginStore(p: AccountStore): LoginStore

    @Binds abstract fun setCreator(c: CreateWithStore): SetCreator

    @Binds abstract fun tokenRotator(r: ServerTokenRotator): TokenRotator
}
