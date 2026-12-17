package ch.brickinventoryapp.state.di

import ch.brickinventoryapp.state.session.AccountValues
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.session.SessionService
import ch.brickinventoryapp.state.session.SessionState
import ch.brickinventoryapp.state.session.StoreAccountValues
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
