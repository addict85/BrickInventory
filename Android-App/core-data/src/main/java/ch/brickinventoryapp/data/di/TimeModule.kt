package ch.brickinventoryapp.data.di

import ch.brickinventoryapp.model.time.Clock
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** One wall clock for every injected class; tests build their classes with a fixed one instead. */
@Module
@InstallIn(SingletonComponent::class)
internal object TimeModule {
    @Provides
    fun clock(): Clock = Clock.System
}
