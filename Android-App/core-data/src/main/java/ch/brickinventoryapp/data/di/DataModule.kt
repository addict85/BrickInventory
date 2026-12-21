package ch.brickinventoryapp.data.di

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.preferencesDataStoreFile
import ch.brickinventoryapp.data.session.AccountStore
import ch.brickinventoryapp.dataapi.session.LoginStore
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.network.util.NetworkAddressRules
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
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
}

/** Where an implementation of the data layer answers for an interface: a binding, no code. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class DataBindings {
    @Binds abstract fun loginStore(p: AccountStore): LoginStore
}
