package ch.brickinventoryapp.state.di

import ch.brickinventoryapp.state.session.FilterSource
import ch.brickinventoryapp.state.session.LogoutProcess
import ch.brickinventoryapp.state.session.WarmUp
import ch.brickinventoryapp.state.ui.CollectionWarmUp
import ch.brickinventoryapp.state.ui.DefaultOutboxNotifier
import ch.brickinventoryapp.state.ui.FilterStore
import ch.brickinventoryapp.state.ui.Logout
import ch.brickinventoryapp.state.ui.OutboxNotifier
import ch.brickinventoryapp.state.ui.Scope
import ch.brickinventoryapp.state.ui.ScopeFilterStore
import ch.brickinventoryapp.state.ui.ScopeService
import ch.brickinventoryapp.state.ui.viewmodel.AppMessages
import ch.brickinventoryapp.state.ui.viewmodel.AppTexts
import ch.brickinventoryapp.state.ui.viewmodel.AreaFilter
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.uistate.ScrollMemory
import ch.brickinventoryapp.uistate.ScrollStorage
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

/** Texts, file access and filter store of the shared presentation layer. */
@Module
@InstallIn(SingletonComponent::class)
public object StateModule {

    // The extracted ViewModels only see texts via this interface
    // (files via FileReader from core-data) — this way they run in the JVM test without a context.
    @Provides
    public fun provideTexts(t: AppTexts): Texts = t

    @Provides
    public fun provideLogoutProcess(a: Logout): LogoutProcess = a

    @Provides
    public fun provideWarmUp(v: CollectionWarmUp): WarmUp = v

    @Provides
    public fun provideFilterStore(a: ScopeFilterStore): FilterStore = a

    // The ViewModels only see interfaces, so tests can swap them out without Hilt; the implementations are singletons.
    @Provides public fun provideScope(b: ScopeService): Scope = b

    // The session (state.session) loads after sign-in via these steps of the scope.
    @Provides public fun provideFilterSource(b: ScopeService): FilterSource = b

    @Provides public fun provideOutboxNotifier(a: DefaultOutboxNotifier): OutboxNotifier = a

    // One holder for all tabs: a second one wouldn't have the first one's positions.
    @Provides @Singleton
    public fun provideScrollMemory(): ScrollMemory = ScrollStorage()

    @Provides public fun provideMessages(m: AppMessages): Messages = m

    @Provides public fun provideFilterChoice(f: AreaFilter): FilterChoice = f
}
