package ch.brickinventoryapp.session.di

import ch.brickinventoryapp.session.AccountValues
import ch.brickinventoryapp.session.Session
import ch.brickinventoryapp.session.SessionRepository
import ch.brickinventoryapp.session.SessionService
import ch.brickinventoryapp.session.SessionState
import ch.brickinventoryapp.session.StoreAccountValues
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** The scopes see only the session's interfaces; the implementations are singletons. */
@Module
@InstallIn(SingletonComponent::class)
public object SessionModule {
    @Provides public fun provideSession(s: SessionState): Session = s

    @Provides public fun provideSessionRepository(d: SessionService): SessionRepository = d

    @Provides public fun provideAccountValues(k: StoreAccountValues): AccountValues = k
}
